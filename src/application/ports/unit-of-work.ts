import {
  NotificationRepository,
  ShipmentRepository,
  TrackingEventRepository,
  WebhookConfigRepository,
} from './repositories';

export interface Repositories {
  shipments: ShipmentRepository;
  events: TrackingEventRepository;
  notifications: NotificationRepository;
  webhooks: WebhookConfigRepository;
}

// Everything done inside run() is atomic all or none
export interface UnitOfWork {
  run<T>(work: (repos: Repositories) => Promise<T>): Promise<T>;
}