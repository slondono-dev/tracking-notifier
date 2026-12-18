import { PoolClient } from 'pg';
import { Repositories } from '../../application/ports/unit-of-work';
import { EventConflictError } from '../../domain/errors';
import { Notification, NotificationStatus } from '../../domain/notification';
import { Shipment } from '../../domain/shipment';
import { ShipmentStatus } from '../../domain/shipment-status';
import { TrackingEvent } from '../../domain/tracking-event';


export function createPgRepositories(client: PoolClient): Repositories {
  async function findShipment(tenantId: string, trackingNumber: string): Promise<Shipment | undefined> {
    const result = await client.query(
      `SELECT tenant_id, tracking_number, current_status, last_event_at
         FROM shipment
        WHERE tenant_id = $1 AND tracking_number = $2`,
      [tenantId, trackingNumber],
    );
    const row = result.rows[0];
    if (!row) {
      return undefined;
    }
    return new Shipment(row.tenant_id, row.tracking_number, row.current_status as ShipmentStatus, row.last_event_at);
  }

  return {
    shipments: {
      async findForUpdate(tenantId, trackingNumber) {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${tenantId}:${trackingNumber}`]);
        return findShipment(tenantId, trackingNumber);
      },

      find: findShipment,

      async save(shipment) {
        await client.query(
          `INSERT INTO shipment (tenant_id, tracking_number, current_status, last_event_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (tenant_id, tracking_number)
           DO UPDATE SET current_status = $3, last_event_at = $4, updated_at = now()`,
          [shipment.tenantId, shipment.trackingNumber, shipment.currentStatus, shipment.lastEventAt],
        );
      },
    },

    events: {
      async findById(tenantId, eventId) {
        const result = await client.query(
          `SELECT e.tenant_id, e.event_id, s.tracking_number, e.status, e.occurred_at, e.note
             FROM tracking_event e
             JOIN shipment s ON s.id_shipment = e.fk_shipment
            WHERE e.tenant_id = $1 AND e.event_id = $2`,
          [tenantId, eventId],
        );
        return result.rows[0] ? toTrackingEvent(result.rows[0]) : undefined;
      },

      async add(event) {
        try {
          await client.query(
            `INSERT INTO tracking_event (fk_shipment, tenant_id, event_id, status, occurred_at, note)
             SELECT id_shipment, $1, $2, $4, $5, $6
               FROM shipment
              WHERE tenant_id = $1 AND tracking_number = $3`,
            [event.tenantId, event.eventId, event.trackingNumber, event.status, event.occurredAt, event.note ?? null],
          );
        } catch (error) {
          if (isUniqueViolation(error, 'uq_tracking_event_tenant_event')) {
            throw new EventConflictError(event.eventId);
          }
          throw error;
        }
      },

      async listByShipment(tenantId, trackingNumber) {
        const result = await client.query(
          `SELECT e.tenant_id, e.event_id, s.tracking_number, e.status, e.occurred_at, e.note
             FROM tracking_event e
             JOIN shipment s ON s.id_shipment = e.fk_shipment
            WHERE s.tenant_id = $1 AND s.tracking_number = $2
            ORDER BY e.occurred_at, e.received_at`,
          [tenantId, trackingNumber],
        );
        return result.rows.map(toTrackingEvent);
      },
    },

    notifications: {
      async enqueue(tenantId, eventId, now) {
        await client.query(
          `INSERT INTO notification (fk_tracking_event, tenant_id, status, next_attempt_at)
           SELECT id_tracking_event, $1, 'PENDING', $3
             FROM tracking_event
            WHERE tenant_id = $1 AND event_id = $2`,
          [tenantId, eventId, now],
        );
      },

      async claimNextDue(now, leaseUntil) {
        // 1 pick the oldest due row that no other worker has locked
        // 2 move its next_attempt_at to leaseUntil: after the commit it is no longer "due",
        //   so the HTTP call can happen outside the transaction without another worker taking it.
        //   If the process dies while sending, the row becomes due again when the lease ends
        const result = await client.query(
          `WITH next AS (
             SELECT id_notification
               FROM notification
              WHERE status = 'PENDING' AND next_attempt_at <= $1
              ORDER BY next_attempt_at, id_notification
              LIMIT 1
              FOR UPDATE SKIP LOCKED
           ), claimed AS (
             UPDATE notification n
                SET next_attempt_at = $2, updated_at = now()
               FROM next
              WHERE n.id_notification = next.id_notification
             RETURNING n.*
           )
           SELECT c.id_notification, c.tenant_id, e.event_id, c.status, c.attempts, c.next_attempt_at, c.last_error
             FROM claimed c
             JOIN tracking_event e ON e.id_tracking_event = c.fk_tracking_event`,
          [now, leaseUntil],
        );
        return result.rows[0] ? toNotification(result.rows[0]) : undefined;
      },

      async markDelivered(id, attempts) {
        await client.query(
          `UPDATE notification
              SET status = 'DELIVERED', attempts = $2, last_error = NULL, updated_at = now()
            WHERE id_notification = $1`,
          [id, attempts],
        );
      },

      async scheduleRetry(id, attempts, nextAttemptAt, error) {
        await client.query(
          `UPDATE notification
              SET attempts = $2, next_attempt_at = $3, last_error = $4, updated_at = now()
            WHERE id_notification = $1`,
          [id, attempts, nextAttemptAt, error],
        );
      },

      async markFailed(id, attempts, error) {
        await client.query(
          `UPDATE notification
              SET status = 'FAILED', attempts = $2, last_error = $3, updated_at = now()
            WHERE id_notification = $1`,
          [id, attempts, error],
        );
      },

      async list(tenantId, status) {
        const result = await client.query(
          `SELECT n.id_notification, n.tenant_id, e.event_id, n.status, n.attempts, n.next_attempt_at, n.last_error
             FROM notification n
             JOIN tracking_event e ON e.id_tracking_event = n.fk_tracking_event
            WHERE n.tenant_id = $1 AND ($2::text IS NULL OR n.status = $2)
            ORDER BY n.id_notification`,
          [tenantId, status ?? null],
        );
        return result.rows.map(toNotification);
      },
    },

    webhooks: {
      async save(tenantId, url) {
        await client.query(
          `INSERT INTO webhook (tenant_id, url)
           VALUES ($1, $2)
           ON CONFLICT (tenant_id) DO UPDATE SET url = $2, updated_at = now()`,
          [tenantId, url],
        );
      },

      async findUrl(tenantId) {
        const result = await client.query('SELECT url FROM webhook WHERE tenant_id = $1', [tenantId]);
        return result.rows[0]?.url;
      },
    },
  };
}

// 23505 is the PostgreSQL code for "duplicate key value violates unique constraint"
function isUniqueViolation(error: unknown, constraint: string): boolean {
  const pgError = error as { code?: string; constraint?: string };
  return pgError?.code === '23505' && pgError.constraint === constraint;
}

// The functions below translate a database row of snake_case to camelCase

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toTrackingEvent(row: any): TrackingEvent {
  return {
    tenantId: row.tenant_id,
    eventId: row.event_id,
    trackingNumber: row.tracking_number,
    status: row.status as ShipmentStatus,
    occurredAt: row.occurred_at,
    note: row.note ?? undefined,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toNotification(row: any): Notification {
  return {
    id: Number(row.id_notification),
    tenantId: row.tenant_id,
    eventId: row.event_id,
    status: row.status as NotificationStatus,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    lastError: row.last_error ?? undefined,
  };
}