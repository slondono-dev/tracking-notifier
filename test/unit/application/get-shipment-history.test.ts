import { expect, test } from 'vitest';
import { GetShipmentHistory } from '../../../src/application/use-cases/get-shipment-history';
import { RegisterEvent } from '../../../src/application/use-cases/register-event';
import { ShipmentNotFoundError } from '../../../src/domain/errors';
import { FixedClock, InMemoryUnitOfWork } from './in-memory';

async function setup() {
  const db = new InMemoryUnitOfWork();
  const registerEvent = new RegisterEvent(db, new FixedClock(new Date('2026-01-10T18:00:00Z')));

  // Registered out of order on purpose EN_RUTA arrives before CREADA
  await registerEvent.execute({
    eventId: '22222222-2222-4222-8222-222222222222',
    tenantId: 'tenant-a',
    trackingNumber: 'GUIA-001',
    status: 'EN_RUTA',
    occurredAt: new Date('2026-01-10T15:00:00Z'),
  });
  await registerEvent.execute({
    eventId: '11111111-1111-4111-8111-111111111111',
    tenantId: 'tenant-a',
    trackingNumber: 'GUIA-001',
    status: 'CREADA',
    occurredAt: new Date('2026-01-10T10:00:00Z'),
  });

  return new GetShipmentHistory(db);
}

test('returns the current status and the events in chronological order', async () => {
  const getHistory = await setup();

  const history = await getHistory.execute('tenant-a', 'GUIA-001');

  expect(history.currentStatus).toBe('EN_RUTA');
  expect(history.events.map((e) => e.status)).toEqual(['CREADA', 'EN_RUTA']);
});

test('a tenant cannot see a shipment of another tenant', async () => {
  const getHistory = await setup();

  await expect(getHistory.execute('tenant-b', 'GUIA-001')).rejects.toThrow(ShipmentNotFoundError);
});