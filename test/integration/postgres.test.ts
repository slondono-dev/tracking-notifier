import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { GetShipmentHistory } from '../../src/application/use-cases/get-shipment-history';
import { RegisterEvent } from '../../src/application/use-cases/register-event';
import { InvalidTransitionError, ShipmentNotFoundError } from '../../src/domain/errors';
import { TrackingEvent } from '../../src/domain/tracking-event';
import { migrate } from '../../src/infrastructure/postgres/migrate';
import { PgUnitOfWork } from '../../src/infrastructure/postgres/pg-unit-of-work';
import { createPool } from '../../src/infrastructure/postgres/pool';


const systemClock = { now: () => new Date() };

function anEvent(overrides: Partial<TrackingEvent> = {}): TrackingEvent {
  return {
    eventId: '11111111-1111-4111-8111-111111111111',
    tenantId: 'tenant-a',
    trackingNumber: 'GUIA-001',
    status: 'CREADA',
    occurredAt: new Date('2026-01-10T10:00:00Z'),
    note: 'Paquete recibido en bodega',
    ...overrides,
  };
}

describe('PostgreSQL adapters', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let unitOfWork: PgUnitOfWork;
  let registerEvent: RegisterEvent;

  async function count(table: string): Promise<number> {
    const result = await pool.query(`SELECT count(*)::int AS total FROM ${table}`);
    return result.rows[0].total;
  }

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    pool = createPool(container.getConnectionUri());
    await migrate(pool, 'migrations');
    unitOfWork = new PgUnitOfWork(pool);
    registerEvent = new RegisterEvent(unitOfWork, systemClock);
  });

  afterAll(async () => {
    await pool.end();
    await container.stop();
  });

  beforeEach(async () => {
    await pool.query('TRUNCATE notification, tracking_event, shipment, webhook');
  });

  test('running the migrations twice changes nothing', async () => {
    await expect(migrate(pool, 'migrations')).resolves.toBeUndefined();
  });

  test('a registered event is stored with its shipment and one pending notification', async () => {
    await registerEvent.execute(anEvent());

    const history = await new GetShipmentHistory(unitOfWork).execute('tenant-a', 'GUIA-001');
    expect(history.currentStatus).toBe('CREADA');
    expect(history.events).toEqual([anEvent()]);

    const notifications = await pool.query('SELECT status, attempts FROM notification');
    expect(notifications.rows).toEqual([{ status: 'PENDING', attempts: 0 }]);
  });

  test('the same event sent twice at the same time is stored once', async () => {
    const results = await Promise.all([registerEvent.execute(anEvent()), registerEvent.execute(anEvent())]);

    expect(results.map((r) => r.duplicate).sort()).toEqual([false, true]);
    expect(await count('tracking_event')).toBe(1);
    expect(await count('notification')).toBe(1);
  });

  test('two different first events of the same shipment at the same time are both stored', async () => {
    await Promise.all([
      registerEvent.execute(anEvent()),
      registerEvent.execute(
        anEvent({
          eventId: '22222222-2222-4222-8222-222222222222',
          status: 'EN_RUTA',
          occurredAt: new Date('2026-01-10T12:00:00Z'),
        }),
      ),
    ]);

    expect(await count('shipment')).toBe(1);
    expect(await count('tracking_event')).toBe(2);
    const history = await new GetShipmentHistory(unitOfWork).execute('tenant-a', 'GUIA-001');
    expect(history.currentStatus).toBe('EN_RUTA');
  });

  test('a rejected event leaves nothing behind (the transaction is rolled back)', async () => {
    await registerEvent.execute(anEvent({ status: 'ENTREGADA' }));

    const rejected = anEvent({
      eventId: '22222222-2222-4222-8222-222222222222',
      status: 'EN_RUTA',
      occurredAt: new Date('2026-01-11T10:00:00Z'),
    });

    await expect(registerEvent.execute(rejected)).rejects.toThrow(InvalidTransitionError);
    expect(await count('tracking_event')).toBe(1);
    expect(await count('notification')).toBe(1);
  });

  test('a tenant never sees the shipments of another tenant', async () => {
    await registerEvent.execute(anEvent({ tenantId: 'tenant-a' }));

    const getHistory = new GetShipmentHistory(unitOfWork);

    await expect(getHistory.execute('tenant-b', 'GUIA-001')).rejects.toThrow(ShipmentNotFoundError);
  });

  test('two tenants can use the same tracking number and the same eventId', async () => {
    await registerEvent.execute(anEvent({ tenantId: 'tenant-a', status: 'CREADA' }));
    await registerEvent.execute(anEvent({ tenantId: 'tenant-b', status: 'EN_RUTA' }));

    const getHistory = new GetShipmentHistory(unitOfWork);

    expect((await getHistory.execute('tenant-a', 'GUIA-001')).currentStatus).toBe('CREADA');
    expect((await getHistory.execute('tenant-b', 'GUIA-001')).currentStatus).toBe('EN_RUTA');
  });

  test('a notification claimed by one worker is skipped by another', async () => {
    await registerEvent.execute(anEvent());
    const now = new Date();
    const leaseUntil = new Date(now.getTime() + 60_000);

    await unitOfWork.run(async (firstWorker) => {
      const claimed = await firstWorker.notifications.claimNextDue(now, leaseUntil);
      expect(claimed).toBeDefined();

      // While the first transaction is still open, a second worker finds nothing to take
      const seenBySecondWorker = await unitOfWork.run((secondWorker) =>
        secondWorker.notifications.claimNextDue(now, leaseUntil),
      );
      expect(seenBySecondWorker).toBeUndefined();
    });
  });

  test('a claimed notification stays reserved after the claim is committed', async () => {
    await registerEvent.execute(anEvent());
    const now = new Date();
    const leaseUntil = new Date(now.getTime() + 60_000);

    const claimed = await unitOfWork.run((worker) => worker.notifications.claimNextDue(now, leaseUntil));
    expect(claimed).toBeDefined();

    // The HTTP call happens after this commit: another worker must still not take it
    expect(await unitOfWork.run((worker) => worker.notifications.claimNextDue(now, leaseUntil))).toBeUndefined();

    // If the first worker died while sending, the row is due again once the lease is over
    const afterLease = new Date(leaseUntil.getTime() + 1);
    expect(await unitOfWork.run((worker) => worker.notifications.claimNextDue(afterLease, afterLease))).toBeDefined();
  });
});