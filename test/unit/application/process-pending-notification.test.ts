import { beforeEach, describe, expect, test } from 'vitest';
import { ProcessPendingNotification } from '../../../src/application/use-cases/process-pending-notification';
import { RegisterEvent } from '../../../src/application/use-cases/register-event';
import { FakeWebhookSender, FixedClock, InMemoryUnitOfWork } from './in-memory';

const NOW = new Date('2026-01-10T12:00:00Z');
const RETRY_POLICY = { maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 60_000 };
const WEBHOOK_URL = 'https://client.example.com/hook';

describe('ProcessPendingNotification', () => {
  let db: InMemoryUnitOfWork;
  let clock: FixedClock;
  let sender: FakeWebhookSender;
  let processNotification: ProcessPendingNotification;

  beforeEach(async () => {
    db = new InMemoryUnitOfWork();
    clock = new FixedClock(NOW);
    sender = new FakeWebhookSender();
    processNotification = new ProcessPendingNotification(db, sender, clock, RETRY_POLICY);

    db.webhookUrls.set('tenant-a', WEBHOOK_URL);
    await new RegisterEvent(db, clock).execute({
      eventId: '11111111-1111-4111-8111-111111111111',
      tenantId: 'tenant-a',
      trackingNumber: 'GUIA-001',
      status: 'CREADA',
      occurredAt: new Date('2026-01-10T10:00:00Z'),
    });
  });

  test('does nothing when there is no pending notification', async () => {
    db.notifications = [];

    expect(await processNotification.execute()).toBe(false);
    expect(sender.calls).toHaveLength(0);
  });

  test('a successful delivery marks the notification DELIVERED', async () => {
    await processNotification.execute();

    expect(sender.calls).toHaveLength(1);
    expect(sender.calls[0].url).toBe(WEBHOOK_URL);
    expect(db.notifications[0]).toMatchObject({ status: 'DELIVERED', attempts: 1 });
  });

  test('a failed delivery stays PENDING and is scheduled after the first wait', async () => {
    sender.failWith('HTTP 500');

    await processNotification.execute();

    expect(db.notifications[0]).toMatchObject({
      status: 'PENDING',
      attempts: 1,
      lastError: 'HTTP 500',
      nextAttemptAt: new Date(NOW.getTime() + 1000),
    });
  });

  test('a notification is not retried before its wait is over', async () => {
    sender.failWith('HTTP 500');
    await processNotification.execute();

    clock.advanceMs(999);

    expect(await processNotification.execute()).toBe(false);
    expect(sender.calls).toHaveLength(1);
  });

  test('after 5 failed attempts the notification is FAILED and is not sent again', async () => {
    sender.failWith('timeout');

    for (let attempt = 1; attempt <= 5; attempt++) {
      await processNotification.execute();
      clock.advanceMs(60_000);
    }

    expect(db.notifications[0]).toMatchObject({ status: 'FAILED', attempts: 5, lastError: 'timeout' });
    expect(await processNotification.execute()).toBe(false);
    expect(sender.calls).toHaveLength(5);
  });

  test('a delivery that succeeds on a retry ends DELIVERED', async () => {
    sender.failWith('HTTP 503');
    await processNotification.execute();
    clock.advanceMs(1000);
    sender.succeed();

    await processNotification.execute();

    expect(db.notifications[0]).toMatchObject({ status: 'DELIVERED', attempts: 2 });
  });

  test('while one webhook is still answering, another notification can be sent', async () => {
    await new RegisterEvent(db, clock).execute({
      eventId: '22222222-2222-4222-8222-222222222222',
      tenantId: 'tenant-a',
      trackingNumber: 'GUIA-002',
      status: 'CREADA',
      occurredAt: new Date('2026-01-10T10:00:00Z'),
    });
    // The first call hangs until the test releases it, like a slow client
    let releaseFirstCall: () => void = () => {};
    const slowSender = new FakeWebhookSender();
    const originalSend = slowSender.send.bind(slowSender);
    let started = 0;
    slowSender.send = async (url, event) => {
      started++;
      if (started === 1) {
        await new Promise<void>((resolve) => (releaseFirstCall = resolve));
      }
      return originalSend(url, event);
    };
    const processor = new ProcessPendingNotification(db, slowSender, clock, RETRY_POLICY);

    const first = processor.execute();
    await new Promise((resolve) => setImmediate(resolve));
    await processor.execute();

    expect(slowSender.calls.map((call) => call.event.trackingNumber)).toEqual(['GUIA-002']);
    releaseFirstCall();
    await first;
    expect(db.notifications.map((n) => n.status)).toEqual(['DELIVERED', 'DELIVERED']);
  });

  test('a tenant without webhook counts as a failed attempt', async () => {
    db.webhookUrls.clear();

    await processNotification.execute();

    expect(sender.calls).toHaveLength(0);
    expect(db.notifications[0]).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'webhook not configured' });
  });
});