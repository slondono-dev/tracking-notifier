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