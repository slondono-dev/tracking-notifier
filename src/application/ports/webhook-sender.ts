import { TrackingEvent } from '../../domain/tracking-event';

export type SendResult = { ok: true } | { ok: false; error: string };

// Delivers one event to a tenant's webhook
export interface WebhookSender {
  send(url: string, event: TrackingEvent): Promise<SendResult>;
}
