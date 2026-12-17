import { SendResult, WebhookSender } from '../../application/ports/webhook-sender';
import { TrackingEvent } from '../../domain/tracking-event';

// Sends the event to the tenant's URL with an HTTP POST

export class HttpWebhookSender implements WebhookSender {
  constructor(private readonly timeoutMs: number) {}

  async send(url: string, event: TrackingEvent): Promise<SendResult> {
    const body = JSON.stringify({
      eventId: event.eventId,
      trackingNumber: event.trackingNumber,
      estado: event.status,
      fechaEvento: event.occurredAt.toISOString(),
      observacion: event.note,
    });

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // Delivery is "at least once", so the receiver can use this id to ignore repeats
          'X-Event-Id': event.eventId,
        },
        body,
        // Gives up if the receiver takes longer than the timeout
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (response.ok) {
        return { ok: true };
      }
      return { ok: false, error: `webhook answered HTTP ${response.status}` };
    } catch (error) {
      const reason = error instanceof Error ? error.name : 'unknown error';
      return { ok: false, error: `webhook request failed: ${reason}` };
    }
  }
}