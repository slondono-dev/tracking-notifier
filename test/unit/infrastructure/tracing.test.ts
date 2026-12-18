import { describe, expect, it } from 'vitest';
import { SendResult, WebhookSender } from '../../../src/application/ports/webhook-sender';
import { TrackingEvent } from '../../../src/domain/tracking-event';
import { TracedWebhookSender } from '../../../src/infrastructure/tracing';

const event = { eventId: 'evt-1' } as TrackingEvent;

function senderReturning(result: SendResult): WebhookSender {
  return { send: async () => result };
}

describe('TracedWebhookSender', () => {
  it('returns the inner sender result when delivery works', async () => {
    const sender = new TracedWebhookSender(senderReturning({ ok: true }));
    expect(await sender.send('http://receiver/hook', event)).toEqual({ ok: true });
  });

  it('returns the inner sender error unchanged when delivery fails', async () => {
    const failure = { ok: false as const, error: 'webhook answered HTTP 500' };
    const sender = new TracedWebhookSender(senderReturning(failure));
    expect(await sender.send('http://receiver/fail', event)).toEqual(failure);
  });
});
