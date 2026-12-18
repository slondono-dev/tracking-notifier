import { describe, expect, test } from 'vitest';
import { InvalidTransitionError, LateFinalEventError } from '../../../src/domain/errors';
import { Shipment } from '../../../src/domain/shipment';
import { ShipmentStatus } from '../../../src/domain/shipment-status';
import { TrackingEvent } from '../../../src/domain/tracking-event';

function eventWith(status: ShipmentStatus, occurredAt: string): TrackingEvent {
  return {
    eventId: '11111111-1111-4111-8111-111111111111',
    tenantId: 'tenant-a',
    trackingNumber: 'GUIA-001',
    status,
    occurredAt: new Date(occurredAt),
  };
}

function shipmentIn(status: ShipmentStatus): Shipment {
  return Shipment.startWith(eventWith(status, '2026-01-10T10:00:00Z'));
}

describe('Shipment', () => {
  test('the first event creates the shipment in the reported status', () => {
    const shipment = Shipment.startWith(eventWith('CREADA', '2026-01-10T10:00:00Z'));

    expect(shipment.currentStatus).toBe('CREADA');
    expect(shipment.lastEventAt).toEqual(new Date('2026-01-10T10:00:00Z'));
  });

  test('a newer event changes the current status', () => {
    const shipment = shipmentIn('CREADA');

    shipment.applyEvent(eventWith('EN_RUTA', '2026-01-10T12:00:00Z'));

    expect(shipment.currentStatus).toBe('EN_RUTA');
    expect(shipment.lastEventAt).toEqual(new Date('2026-01-10T12:00:00Z'));
  });

  test.each(['ENTREGADA', 'DEVUELTA'] as const)('a shipment in %s rejects any new event', (finalStatus) => {
    const shipment = shipmentIn(finalStatus);

    expect(() => shipment.applyEvent(eventWith('EN_RUTA', '2026-01-11T10:00:00Z'))).toThrow(InvalidTransitionError);
    expect(shipment.currentStatus).toBe(finalStatus);
  });

  test('a final shipment rejects late events too', () => {
    const shipment = shipmentIn('ENTREGADA');

    expect(() => shipment.applyEvent(eventWith('EN_RUTA', '2026-01-09T10:00:00Z'))).toThrow(InvalidTransitionError);
  });

  test('an event older than the last one does not change the current status', () => {
    const shipment = shipmentIn('EN_RUTA');

    shipment.applyEvent(eventWith('CREADA', '2026-01-09T10:00:00Z'));

    expect(shipment.currentStatus).toBe('EN_RUTA');
    expect(shipment.lastEventAt).toEqual(new Date('2026-01-10T10:00:00Z'));
  });

  test.each(['ENTREGADA', 'DEVUELTA'] as const)('a late %s event is rejected and changes nothing', (finalStatus) => {
    const shipment = shipmentIn('EN_RUTA');

    expect(() => shipment.applyEvent(eventWith(finalStatus, '2026-01-09T10:00:00Z'))).toThrow(LateFinalEventError);
    expect(shipment.currentStatus).toBe('EN_RUTA');
    expect(shipment.lastEventAt).toEqual(new Date('2026-01-10T10:00:00Z'));
  });

  test('a shipment EN_RUTA cannot go back to CREADA', () => {
    const shipment = shipmentIn('EN_RUTA');

    expect(() => shipment.applyEvent(eventWith('CREADA', '2026-01-10T15:00:00Z'))).toThrow(InvalidTransitionError);
    expect(shipment.currentStatus).toBe('EN_RUTA');
  });

  test('a shipment cannot be created twice', () => {
    const shipment = shipmentIn('CREADA');

    expect(() => shipment.applyEvent(eventWith('CREADA', '2026-01-10T15:00:00Z'))).toThrow(InvalidTransitionError);
  });

  test('repeating EN_RUTA with a newer date is accepted', () => {
    const shipment = shipmentIn('EN_RUTA');

    shipment.applyEvent(eventWith('EN_RUTA', '2026-01-10T15:00:00Z'));

    expect(shipment.currentStatus).toBe('EN_RUTA');
    expect(shipment.lastEventAt).toEqual(new Date('2026-01-10T15:00:00Z'));
  });


  test('a shipment in CREADA can go directly to ENTREGADA', () => {
    const shipment = shipmentIn("CREADA");
    shipment.applyEvent(eventWith('ENTREGADA', '2026-01-10T20:00:00Z'));
    expect(shipment.currentStatus).toBe('ENTREGADA');
  })


  test ('a shipment only be change to CANCELADA if it was CREADA', () =>{
    const shipment = shipmentIn("CREADA");
    shipment.applyEvent(eventWith('CANCELADA', '2026-01-10T15:00:00Z'));
    expect(shipment.currentStatus).toBe('CANCELADA');
  })


  test('a shipment can´t be CANCELADA when status is different to CREADA', () => {
    const shipment = shipmentIn("EN_RUTA");
    expect(() => shipment.applyEvent(eventWith('CANCELADA', '2026-01-10T15:00:00Z'))).toThrow(InvalidTransitionError);
    expect(shipment.currentStatus).toBe('EN_RUTA');
  })

});
