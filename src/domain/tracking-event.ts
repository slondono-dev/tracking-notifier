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