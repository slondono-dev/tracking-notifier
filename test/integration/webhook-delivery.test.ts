import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { ConfigureWebhook } from '../../src/application/use-cases/configure-webhook';
import { ListNotifications } from '../../src/application/use-cases/list-notifications';
import { ProcessPendingNotification } from '../../src/application/use-cases/process-pending-notification';
import { RegisterEvent } from '../../src/application/use-cases/register-event';
import { createLogger } from '../../src/infrastructure/logger';
import { migrate } from '../../src/infrastructure/postgres/migrate';
import { PgUnitOfWork } from '../../src/infrastructure/postgres/pg-unit-of-work';
import { createPool } from '../../src/infrastructure/postgres/pool';
import { HttpWebhookSender } from '../../src/infrastructure/webhook/http-webhook-sender';
import { NotificationWorker } from '../../src/infrastructure/worker/notification-worker';

// The whole delivery path with real pieces

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const clock = { now: () => new Date() };

interface ReceivedCall {
  eventIdHeader: string | undefined;
  body: unknown;
}

describe('webhook delivery', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let unitOfWork: PgUnitOfWork;
  let receiver: Server;
  let receiverUrl: string;
  let worker: NotificationWorker;

  // What the fake receiver saw, and how it must answer.
  let received: ReceivedCall[] = [];
  let answerWith: (callNumber: number) => { status: number; delayMs?: number };

  function startWorker(maxAttempts: number, timeoutMs = 1000) {
    worker = new NotificationWorker(
      new ProcessPendingNotification(unitOfWork, new HttpWebhookSender(timeoutMs), clock, {
        maxAttempts,
        baseDelayMs: 20,
        maxDelayMs: 100,
      }),
      20,
      createLogger('silent'),
    );
    worker.start();
  }

  async function registerOneEvent() {
    await new ConfigureWebhook(unitOfWork).execute('tenant-a', receiverUrl);
    await new RegisterEvent(unitOfWork, clock).execute({
      eventId: EVENT_ID,
      tenantId: 'tenant-a',
      trackingNumber: 'GUIA-001',
      status: 'CREADA',
      occurredAt: new Date('2026-01-10T10:00:00Z'),
    });
  }

  // Asks every 20 ms until the notification reaches the expected status
  async function waitForStatus(status: string) {
    const listNotifications = new ListNotifications(unitOfWork);
    for (let i = 0; i < 250; i++) {
      const [notification] = await listNotifications.execute('tenant-a');
      if (notification?.status === status) {
        return notification;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`notification never reached status ${status}`);
  }

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    pool = createPool(container.getConnectionUri());
    await migrate(pool, 'migrations');
    unitOfWork = new PgUnitOfWork(pool);

    receiver = createServer((req, res) => {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        received.push({ eventIdHeader: req.headers['x-event-id'] as string | undefined, body: JSON.parse(raw) });
        const answer = answerWith(received.length);
        setTimeout(() => {
          res.statusCode = answer.status;
          res.end();
        }, answer.delayMs ?? 0);
      });
    });
    receiver.listen(0);
    receiverUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`;
  });

  afterAll(async () => {
    receiver.close();
    await pool.end();
    await container.stop();
  });

  beforeEach(async () => {
    await pool.query('TRUNCATE notification, tracking_event, shipment, webhook');
    received = [];
    answerWith = () => ({ status: 200 });
  });

  test('delivers the event to the tenant webhook', async () => {
    startWorker(5);
    await registerOneEvent();

    const notification = await waitForStatus('DELIVERED');
    await worker.stop();

    expect(notification.attempts).toBe(1);
    expect(received).toEqual([
      {
        eventIdHeader: EVENT_ID,
        body: { eventId: EVENT_ID, trackingNumber: 'GUIA-001', estado: 'CREADA', fechaEvento: '2026-01-10T10:00:00.000Z' },
      },
    ]);
  });

  test('retries after failures until the webhook answers OK', async () => {
    // The first two calls fail, the third one works.
    answerWith = (callNumber) => ({ status: callNumber < 3 ? 500 : 200 });
    startWorker(5);
    await registerOneEvent();

    const notification = await waitForStatus('DELIVERED');
    await worker.stop();

    expect(notification.attempts).toBe(3);
    expect(received).toHaveLength(3);
  });

  test('marks the notification as FAILED after the last attempt', async () => {
    answerWith = () => ({ status: 500 });
    startWorker(3);
    await registerOneEvent();

    const notification = await waitForStatus('FAILED');
    await worker.stop();

    expect(notification.attempts).toBe(3);
    expect(notification.lastError).toBe('webhook answered HTTP 500');
    expect(received).toHaveLength(3);
  });

  test('treats a webhook slower than the timeout as a failure', async () => {
    answerWith = () => ({ status: 200, delayMs: 300 });
    startWorker(1, 50);
    await registerOneEvent();

    const notification = await waitForStatus('FAILED');
    await worker.stop();

    expect(notification.lastError).toBe('webhook request failed: TimeoutError');
  });
});