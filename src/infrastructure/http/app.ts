import express, { Express, Request, RequestHandler } from 'express';
import { ConfigureWebhook } from '../../application/use-cases/configure-webhook';
import { GetShipmentHistory } from '../../application/use-cases/get-shipment-history';
import { GetWebhook } from '../../application/use-cases/get-webhook';
import { ListNotifications } from '../../application/use-cases/list-notifications';

import { RegisterEvent } from '../../application/use-cases/register-event';
import { TrackingEvent } from '../../domain/tracking-event';
import { Logger } from '../logger';
import { errorHandler, HttpError, notFoundHandler } from './errors';
import {
  eventBodySchema,
  notificationsQuerySchema,
  tenantIdSchema,
  trackingNumberSchema,
  webhookBodySchema,
} from './schemas';

export interface AppDependencies {
  registerEvent: RegisterEvent;
  getShipmentHistory: GetShipmentHistory;
  configureWebhook: ConfigureWebhook;
  getWebhook: GetWebhook;
  listNotifications: ListNotifications;
  logger: Logger;
  readMetrics: () => Promise<string>;
  tracing?: RequestHandler;
}

// The tenant always comes from the X-Tenant-Id header
function tenantOf(req: Request): string {
  const result = tenantIdSchema.safeParse(req.header('X-Tenant-Id'));
  if (!result.success) {
    throw new HttpError(400, 'INVALID_TENANT', 'Header X-Tenant-Id is required');
  }
  return result.data;
}

// Translates a domain event to the public contract (field names in Spanish).
function toEventResponse(event: TrackingEvent) {
  return {
    eventId: event.eventId,
    estado: event.status,
    fechaEvento: event.occurredAt.toISOString(),
    observacion: event.note,
  };
}

export function createApp(deps: AppDependencies): Express {
  const app = express();
  if (deps.tracing) {
    app.use(deps.tracing);
  }
  app.use(express.json({ limit: '100kb' }));

  // One JSON log line per request
  app.use((req, res, next) => {
    const startedAt = Date.now();
    res.on('finish', () => {
      deps.logger.info(
        {
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - startedAt,
          tenantId: req.header('X-Tenant-Id'),
        },
        'request completed',
      );
    });
    next();
  });

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.get('/metrics', async (_req, res) => {
    res.type('text/plain').send(await deps.readMetrics());
  });

  app.post('/shipments/:trackingNumber/events', async (req, res) => {
    const tenantId = tenantOf(req);
    const trackingNumber = trackingNumberSchema.parse(req.params.trackingNumber);
    const body = eventBodySchema.parse(req.body);

    const result = await deps.registerEvent.execute({
      eventId: body.eventId,
      tenantId,
      trackingNumber,
      status: body.estado,
      occurredAt: new Date(body.fechaEvento),
      note: body.observacion,
    });

    // 201 the first time, 200 when the same event is sent again
    res.status(result.duplicate ? 200 : 201).json(toEventResponse(result.event));
  });

  app.get('/shipments/:trackingNumber', async (req, res) => {
    const tenantId = tenantOf(req);
    const trackingNumber = trackingNumberSchema.parse(req.params.trackingNumber);

    const history = await deps.getShipmentHistory.execute(tenantId, trackingNumber);

    res.json({
      trackingNumber: history.trackingNumber,
      currentStatus: history.currentStatus,
      events: history.events.map(toEventResponse),
    });
  });

  app.put('/webhook', async (req, res) => {
    const tenantId = tenantOf(req);
    const body = webhookBodySchema.parse(req.body);

    await deps.configureWebhook.execute(tenantId, body.url);

    res.json({ url: body.url });
  });

  app.get('/webhook', async (req, res) => {
    const tenantId = tenantOf(req);

    const url = await deps.getWebhook.execute(tenantId);
    if (!url) {
      throw new HttpError(404, 'WEBHOOK_NOT_CONFIGURED', 'This tenant has no webhook configured');
    }

    res.json({ url });
  });

  app.get('/notifications', async (req, res) => {
    const tenantId = tenantOf(req);
    const query = notificationsQuerySchema.parse(req.query);

    const notifications = await deps.listNotifications.execute(tenantId, query.status);

    res.json({
      notifications: notifications.map((n) => ({
        id: n.id,
        eventId: n.eventId,
        status: n.status,
        attempts: n.attempts,
        nextAttemptAt: n.nextAttemptAt.toISOString(),
        lastError: n.lastError,
      })),
    });
  });

  app.use(notFoundHandler);
  app.use(errorHandler(deps.logger));

  return app;
}