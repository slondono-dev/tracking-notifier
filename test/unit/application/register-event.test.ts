import { beforeEach, describe, expect, test } from 'vitest';
import { RegisterEvent } from '../../../src/application/use-cases/register-event';
import { EventConflictError, EventInFutureError, InvalidTransitionError, LateFinalEventError } from '../../../src/domain/errors';
import { TrackingEvent } from '../../../src/domain/tracking-event';
import { FixedClock, InMemoryUnitOfWork } from './in-memory';

const NOW = new Date('2026-01-10T18:00:00Z');

function anEvent(overrides: Partial<TrackingEvent> = {}): TrackingEvent {
  return {
    eventId: '11111111-1111-4111-8111-111111111111',
    tenantId: 'tenant-a',
    trackingNumber: 'GUIA-001',
    status: 'CREADA',
    occurredAt: new Date('2026-01-10T10:00:00Z'),
    ...overrides,
  };
}

describe('RegisterEvent', () => {
  let db: InMemoryUnitOfWork;
  let registerEvent: RegisterEvent;

  beforeEach(() => {
    db = new InMemoryUnitOfWork();
    registerEvent = new RegisterEvent(db, new FixedClock(NOW));
  });

  test('a new event is saved, creates the shipment and queues one notification', async () => {
    const result = await registerEvent.execute(anEvent());

    expect(result.duplicate).toBe(false);
    expect(db.shipments).toHaveLength(1);
    expect(db.shipments[0].currentStatus).toBe('CREADA');
    expect(db.events).toHaveLength(1);
    expect(db.notifications).toHaveLength(1);
    expect(db.notifications[0]).toMatchObject({ status: 'PENDING', attempts: 0, nextAttemptAt: NOW });
  });

  test('the same eventId twice does not duplicate the event nor the notification', async () => {
    await registerEvent.execute(anEvent());

    const second = await registerEvent.execute(anEvent());

    expect(second.duplicate).toBe(true);
    expect(db.events).toHaveLength(1);
    expect(db.notifications).toHaveLength(1);
  });

  test('the same eventId with different data is a conflict', async () => {
    await registerEvent.execute(anEvent());

    await expect(registerEvent.execute(anEvent({ status: 'EN_RUTA' }))).rejects.toThrow(EventConflictError);
    expect(db.events).toHaveLength(1);
  });

  test('an event for a final shipment is rejected and nothing is saved', async () => {
    await registerEvent.execute(anEvent({ status: 'ENTREGADA' }));

    const lateEvent = anEvent({
      eventId: '22222222-2222-4222-8222-222222222222',
      status: 'EN_RUTA',
      occurredAt: new Date('2026-01-10T11:00:00Z'),
    });

    await expect(registerEvent.execute(lateEvent)).rejects.toThrow(InvalidTransitionError);
    expect(db.events).toHaveLength(1);
    expect(db.notifications).toHaveLength(1);
  });

  test('a late event is kept in the history and notified, but does not change the status', async () => {
    await registerEvent.execute(anEvent({ status: 'EN_RUTA', occurredAt: new Date('2026-01-10T15:00:00Z') }));

    await registerEvent.execute(
      anEvent({
        eventId: '22222222-2222-4222-8222-222222222222',
        status: 'CREADA',
        occurredAt: new Date('2026-01-10T10:00:00Z'),
      }),
    );

    expect(db.shipments[0].currentStatus).toBe('EN_RUTA');
    expect(db.events).toHaveLength(2);
    expect(db.notifications).toHaveLength(2);
  });

  test('a late ENTREGADA is rejected, so the history never shows a change after a final status', async () => {
    await registerEvent.execute(anEvent({ status: 'EN_RUTA', occurredAt: new Date('2026-01-10T12:00:00Z') }));

    const lateDelivered = anEvent({
      eventId: '22222222-2222-4222-8222-222222222222',
      status: 'ENTREGADA',
      occurredAt: new Date('2026-01-10T11:00:00Z'),
    });

    await expect(registerEvent.execute(lateDelivered)).rejects.toThrow(LateFinalEventError);
    expect(db.events).toHaveLength(1);
    expect(db.notifications).toHaveLength(1);
  });

  test('an event dated in the future is rejected and nothing is saved', async () => {
    const fromTheFuture = anEvent({ occurredAt: new Date(NOW.getTime() + 6 * 60 * 1000) });

    await expect(registerEvent.execute(fromTheFuture)).rejects.toThrow(EventInFutureError);
    expect(db.shipments).toHaveLength(0);
    expect(db.events).toHaveLength(0);
  });

  test('a few minutes ahead is tolerated (clocks of different servers)', async () => {
    const slightlyAhead = anEvent({ occurredAt: new Date(NOW.getTime() + 4 * 60 * 1000) });

    const result = await registerEvent.execute(slightlyAhead);

    expect(result.duplicate).toBe(false);
  });

  test('the same eventId from two tenants are two different events', async () => {
    await registerEvent.execute(anEvent({ tenantId: 'tenant-a' }));

    const result = await registerEvent.execute(anEvent({ tenantId: 'tenant-b' }));

    expect(result.duplicate).toBe(false);
    expect(db.events).toHaveLength(2);
    expect(db.shipments).toHaveLength(2);
  });
});