import { EventInFutureError } from './errors';
import { ShipmentStatus } from './shipment-status';

// A status change reported for one shipment of one tenant.
export interface TrackingEvent {
  eventId: string;
  tenantId: string;
  trackingNumber: string;
  status: ShipmentStatus;
  occurredAt: Date;
  note?: string;
}

// Two deliveries of the same eventId are a harmless retry only if they carry the same data.
export function isSameEvent(a: TrackingEvent, b: TrackingEvent): boolean {
  return (
    a.trackingNumber === b.trackingNumber &&
    a.status === b.status &&
    a.occurredAt.getTime() === b.occurredAt.getTime() &&
    (a.note ?? null) === (b.note ?? null)
  );
}

// Tolerance for small clock differences between the sender's servers and ours
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

// An event dated in the future would make every real event look "late" and freeze the shipment
export function assertNotInFuture(event: TrackingEvent, now: Date): void {
  if (event.occurredAt.getTime() > now.getTime() + MAX_CLOCK_SKEW_MS) {
    throw new EventInFutureError();
  }
}
