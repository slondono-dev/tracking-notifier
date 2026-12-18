import { Clock } from '../../../src/application/ports/clock';
import { Repositories, UnitOfWork } from '../../../src/application/ports/unit-of-work';
import { SendResult, WebhookSender } from '../../../src/application/ports/webhook-sender';
import { Notification, NotificationStatus } from '../../../src/domain/notification';
import { Shipment } from '../../../src/domain/shipment';
import { TrackingEvent } from '../../../src/domain/tracking-event';

// adapters that keep everything in arrays instead of bd

export class InMemoryUnitOfWork implements UnitOfWork {
  shipments: Shipment[] = [];
  events: TrackingEvent[] = [];
  notifications: Notification[] = [];
  webhookUrls = new Map<string, string>();

  private readonly repos: Repositories = {
    shipments: {
      findForUpdate: async (tenantId, trackingNumber) => this.findShipment(tenantId, trackingNumber),
      find: async (tenantId, trackingNumber) => this.findShipment(tenantId, trackingNumber),
      save: async (shipment) => {
        const existing = this.findShipment(shipment.tenantId, shipment.trackingNumber);
        if (!existing) {
          this.shipments.push(shipment);
        }
      },
    },
    events: {
      findById: async (tenantId, eventId) =>
        this.events.find((e) => e.tenantId === tenantId && e.eventId === eventId),
      add: async (event) => {
        this.events.push(event);
      },
      listByShipment: async (tenantId, trackingNumber) =>
        this.events
          .filter((e) => e.tenantId === tenantId && e.trackingNumber === trackingNumber)
          .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()),
    },
    notifications: {
      enqueue: async (tenantId, eventId, now) => {
        this.notifications.push({
          id: this.notifications.length + 1,
          tenantId,
          eventId,
          status: 'PENDING',
          attempts: 0,
          nextAttemptAt: now,
        });
      },
      claimNextDue: async (now, leaseUntil) => {
        const due = this.notifications.find((n) => n.status === 'PENDING' && n.nextAttemptAt <= now);
        if (due) {
          due.nextAttemptAt = leaseUntil;
        }
        return due ? { ...due } : undefined;
      },
      markDelivered: async (id, attempts) => {
        this.update(id, { status: 'DELIVERED', attempts });
      },
      scheduleRetry: async (id, attempts, nextAttemptAt, error) => {
        this.update(id, { attempts, nextAttemptAt, lastError: error });
      },
      markFailed: async (id, attempts, error) => {
        this.update(id, { status: 'FAILED', attempts, lastError: error });
      },
      list: async (tenantId, status?: NotificationStatus) =>
        this.notifications.filter((n) => n.tenantId === tenantId && (!status || n.status === status)),
    },
    webhooks: {
      save: async (tenantId, url) => {
        this.webhookUrls.set(tenantId, url);
      },
      findUrl: async (tenantId) => this.webhookUrls.get(tenantId),
    },
  };

  run<T>(work: (repos: Repositories) => Promise<T>): Promise<T> {
    return work(this.repos);
  }

  private findShipment(tenantId: string, trackingNumber: string): Shipment | undefined {
    return this.shipments.find((s) => s.tenantId === tenantId && s.trackingNumber === trackingNumber);
  }

  private update(id: number, changes: Partial<Notification>): void {
    const notification = this.notifications.find((n) => n.id === id);
    if (notification) {
      Object.assign(notification, changes);
    }
  }
}

export class FixedClock implements Clock {
  constructor(private current: Date) {}

  now(): Date {
    return this.current;
  }

  advanceMs(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

// A webhook sender that answers whatever the test tells it to, and remembers every call
export class FakeWebhookSender implements WebhookSender {
  calls: { url: string; event: TrackingEvent }[] = [];

  constructor(private result: SendResult = { ok: true }) {}

  failWith(error: string): void {
    this.result = { ok: false, error };
  }

  succeed(): void {
    this.result = { ok: true };
  }

  async send(url: string, event: TrackingEvent): Promise<SendResult> {
    this.calls.push({ url, event });
    return this.result;
  }
}