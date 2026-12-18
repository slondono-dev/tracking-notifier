import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { ConfigureWebhook } from '../../src/application/use-cases/configure-webhook';
import { GetShipmentHistory } from '../../src/application/use-cases/get-shipment-history';
import { GetWebhook } from '../../src/application/use-cases/get-webhook';
import { ListNotifications } from '../../src/application/use-cases/list-notifications';
import { RegisterEvent } from '../../src/application/use-cases/register-event';
import { createApp } from '../../src/infrastructure/http/app';
import { createLogger } from '../../src/infrastructure/logger';
import { migrate } from '../../src/infrastructure/postgres/migrate';
import { PgUnitOfWork } from '../../src/infrastructure/postgres/pg-unit-of-work';
import { createPool } from '../../src/infrastructure/postgres/pool';
import { createMetricsReader } from '../../src/infrastructure/postgres/metrics';

// E2E in the REAL API TEST

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_EVENT_ID = '22222222-2222-4222-8222-222222222222';

describe('HTTP API', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let server: Server;
  let baseUrl: string;

  function call(method: string, path: string, options: { tenant?: string; body?: unknown } = {}) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (options.tenant) {
      headers['X-Tenant-Id'] = options.tenant;
    }
    return fetch(baseUrl + path, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  }

  function createdEvent(overrides: object = {}) {
    return { eventId: EVENT_ID, estado: 'CREADA', fechaEvento: '2026-01-10T10:00:00Z', ...overrides };
  }

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    pool = createPool(container.getConnectionUri());
    await migrate(pool, 'migrations');

    const unitOfWork = new PgUnitOfWork(pool);
    const app = createApp({
      registerEvent: new RegisterEvent(unitOfWork, { now: () => new Date() }),
      getShipmentHistory: new GetShipmentHistory(unitOfWork),
      configureWebhook: new ConfigureWebhook(unitOfWork),
      getWebhook: new GetWebhook(unitOfWork),
      listNotifications: new ListNotifications(unitOfWork),
      logger: createLogger('silent'),
      readMetrics: createMetricsReader(pool),
    });

    // Port 0 asks the operating system for any free port.
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.close();
    await pool.end();
    await container.stop();
  });

  beforeEach(async () => {
    await pool.query('TRUNCATE notification, tracking_event, shipment, webhook');
  });

  test('registers an event with 201 and returns it again with 200 when repeated', async () => {
    const body = createdEvent({ observacion: 'Recibido en bodega' });

    const first = await call('POST', '/shipments/GUIA-001/events', { tenant: 'tenant-a', body });
    const second = await call('POST', '/shipments/GUIA-001/events', { tenant: 'tenant-a', body });

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({
      eventId: EVENT_ID,
      estado: 'CREADA',
      fechaEvento: '2026-01-10T10:00:00.000Z',
      observacion: 'Recibido en bodega',
    });
  });

  test('returns the history with the current status and the events in order', async () => {
    await call('POST', '/shipments/GUIA-001/events', { tenant: 'tenant-a', body: createdEvent() });
    await call('POST', '/shipments/GUIA-001/events', {
      tenant: 'tenant-a',
      body: { eventId: OTHER_EVENT_ID, estado: 'EN_RUTA', fechaEvento: '2026-01-10T12:00:00Z' },
    });

    const response = await call('GET', '/shipments/GUIA-001', { tenant: 'tenant-a' });
    const history = await response.json();

    expect(response.status).toBe(200);
    expect(history.currentStatus).toBe('EN_RUTA');
    expect(history.events.map((e: { estado: string }) => e.estado)).toEqual(['CREADA', 'EN_RUTA']);
  });

  test('answers 404 when another tenant asks for the shipment', async () => {
    await call('POST', '/shipments/GUIA-001/events', { tenant: 'tenant-a', body: createdEvent() });

    const response = await call('GET', '/shipments/GUIA-001', { tenant: 'tenant-b' });

    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe('SHIPMENT_NOT_FOUND');
  });

  test('answers 409 when the shipment is already in a final status', async () => {
    await call('POST', '/shipments/GUIA-001/events', {
      tenant: 'tenant-a',
      body: createdEvent({ estado: 'ENTREGADA' }),
    });

    const response = await call('POST', '/shipments/GUIA-001/events', {
      tenant: 'tenant-a',
      body: { eventId: OTHER_EVENT_ID, estado: 'EN_RUTA', fechaEvento: '2026-01-11T10:00:00Z' },
    });

    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('INVALID_TRANSITION');
  });

  test('answers 409 when the same eventId arrives with different data', async () => {
    await call('POST', '/shipments/GUIA-001/events', { tenant: 'tenant-a', body: createdEvent() });

    const response = await call('POST', '/shipments/GUIA-001/events', {
      tenant: 'tenant-a',
      body: createdEvent({ estado: 'EN_RUTA' }),
    });

    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('EVENT_CONFLICT');
  });

  test('answers 400 with the list of invalid fields', async () => {
    const response = await call('POST', '/shipments/GUIA-001/events', {
      tenant: 'tenant-a',
      body: { eventId: 'not-a-uuid', estado: 'PERDIDA', fechaEvento: 'yesterday' },
    });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details.map((d: { field: string }) => d.field)).toEqual(['eventId', 'estado', 'fechaEvento']);
  });

  test('answers 400 when the tenant header is missing', async () => {
    const response = await call('POST', '/shipments/GUIA-001/events', { body: createdEvent() });

    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('INVALID_TENANT');
  });

  test('answers 400 when the body is not valid JSON', async () => {
    const response = await fetch(baseUrl + '/shipments/GUIA-001/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Tenant-Id': 'tenant-a' },
      body: '{ not json',
    });

    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('INVALID_JSON');
  });

  test('answers 413 with the standard error format when the body is too large', async () => {
    const response = await call('POST', '/shipments/GUIA-001/events', {
      tenant: 'tenant-a',
      body: { ...createdEvent(), observacion: 'x'.repeat(200_000) },
    });

    expect(response.status).toBe(413);
    expect((await response.json()).error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  test('answers 415 when the body uses an unsupported charset', async () => {
    const response = await fetch(baseUrl + '/shipments/GUIA-001/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=latin9', 'X-Tenant-Id': 'tenant-a' },
      body: JSON.stringify(createdEvent()),
    });

    expect(response.status).toBe(415);
    expect((await response.json()).error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  test('answers 400 when the URL is badly encoded', async () => {
    const response = await call('GET', '/shipments/%E0%A4%A', { tenant: 'tenant-a' });

    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('BAD_REQUEST');
  });

  test('answers 422 when fechaEvento is in the future', async () => {
    const response = await call('POST', '/shipments/GUIA-001/events', {
      tenant: 'tenant-a',
      body: createdEvent({ fechaEvento: '2099-01-01T00:00:00Z' }),
    });

    expect(response.status).toBe(422);
    expect((await response.json()).error.code).toBe('EVENT_IN_FUTURE');
  });

  test('answers 409 when a final status arrives older than the last event', async () => {
    await call('POST', '/shipments/GUIA-001/events', {
      tenant: 'tenant-a',
      body: createdEvent({ estado: 'EN_RUTA', fechaEvento: '2026-01-10T12:00:00Z' }),
    });

    const response = await call('POST', '/shipments/GUIA-001/events', {
      tenant: 'tenant-a',
      body: createdEvent({
        eventId: '33333333-3333-4333-8333-333333333333',
        estado: 'ENTREGADA',
        fechaEvento: '2026-01-10T11:00:00Z',
      }),
    });

    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('LATE_FINAL_EVENT');
  });

  test('the same eventId sent at the same time to several shipments: one 201, the rest 409', async () => {
    const responses = await Promise.all(
      ['GUIA-A', 'GUIA-B', 'GUIA-C', 'GUIA-D'].map((trackingNumber) =>
        call('POST', `/shipments/${trackingNumber}/events`, { tenant: 'tenant-a', body: createdEvent() }),
      ),
    );

    expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
  });

  test('saves and returns the webhook of each tenant', async () => {
    const saved = await call('PUT', '/webhook', { tenant: 'tenant-a', body: { url: 'https://example.com/hook' } });
    const own = await call('GET', '/webhook', { tenant: 'tenant-a' });
    const other = await call('GET', '/webhook', { tenant: 'tenant-b' });

    expect(saved.status).toBe(200);
    expect(await own.json()).toEqual({ url: 'https://example.com/hook' });
    expect(other.status).toBe(404);
  });

  test('rejects a webhook URL that is not http or https', async () => {
    const response = await call('PUT', '/webhook', { tenant: 'tenant-a', body: { url: 'ftp://example.com' } });

    expect(response.status).toBe(400);
  });

  test('lists the notifications of the tenant, filtered by status', async () => {
    await call('POST', '/shipments/GUIA-001/events', { tenant: 'tenant-a', body: createdEvent() });

    const pending = await call('GET', '/notifications?status=PENDING', { tenant: 'tenant-a' });
    const failed = await call('GET', '/notifications?status=FAILED', { tenant: 'tenant-a' });
    const otherTenant = await call('GET', '/notifications', { tenant: 'tenant-b' });

    const pendingBody = await pending.json();
    expect(pendingBody.notifications).toHaveLength(1);
    expect(pendingBody.notifications[0]).toMatchObject({ eventId: EVENT_ID, status: 'PENDING', attempts: 0 });
    expect((await failed.json()).notifications).toEqual([]);
    expect((await otherTenant.json()).notifications).toEqual([]);
  });

    test('exposes how many notifications are in each status', async () => {
    await call('POST', '/shipments/GUIA-001/events', { tenant: 'tenant-a', body: createdEvent() });

    const response = await call('GET', '/metrics');
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(text).toContain('tracking_notifier_notifications{status="PENDING"} 1');
    expect(text).toContain('tracking_notifier_notifications{status="FAILED"} 0');
  });

  test('answers 404 with the standard error format for an unknown route', async () => {
    const response = await call('GET', '/nothing-here', { tenant: 'tenant-a' });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });


   test('answers 409 when status is CANCELADA but the first status is EN_RUTA ', async () => {
    await call('POST', '/shipments/GUIA-001/events', {
      tenant: 'tenant-a',
      body: createdEvent({ estado: 'EN_RUTA' }),
    });

    const response = await call('POST', '/shipments/GUIA-001/events', {
      tenant: 'tenant-a',
      body: { eventId: OTHER_EVENT_ID, estado: 'CANCELADA', fechaEvento: '2026-01-11T10:00:00Z' },
    });

    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('INVALID_TRANSITION');
  });


});

