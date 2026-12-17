import { Notification, NotificationStatus } from '../../domain/notification';
import { Shipment } from '../../domain/shipment';
import { TrackingEvent } from '../../domain/tracking-event';

export interface ShipmentRepository {
  // Returns the shipment and blocks other transactions working on the same
  findForUpdate(tenantId: string, trackingNumber: string): Promise<Shipment | undefined>;
  find(tenantId: string, trackingNumber: string): Promise<Shipment | undefined>;
  save(shipment: Shipment): Promise<void>;
}

export interface TrackingEventRepository {
  findById(tenantId: string, eventId: string): Promise<TrackingEvent | undefined>;
  add(event: TrackingEvent): Promise<void>;
  // Chronological order: oldest first.
  listByShipment(tenantId: string, trackingNumber: string): Promise<TrackingEvent[]>;
}

export interface NotificationRepository {
  enqueue(tenantId: string, eventId: string, now: Date): Promise<void>;
  // Takes one PENDING notification whose time has come, lockeddd
  claimNextDue(now: Date): Promise<Notification | undefined>;
  markDelivered(id: number, attempts: number): Promise<void>;
  scheduleRetry(id: number, attempts: number, nextAttemptAt: Date, error: string): Promise<void>;
  markFailed(id: number, attempts: number, error: string): Promise<void>;
  list(tenantId: string, status?: NotificationStatus): Promise<Notification[]>;
}

export interface WebhookConfigRepository {
  save(tenantId: string, url: string): Promise<void>;
  findUrl(tenantId: string): Promise<string | undefined>;
}