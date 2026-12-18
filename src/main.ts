import { ConfigureWebhook } from './application/use-cases/configure-webhook';
import { GetShipmentHistory } from './application/use-cases/get-shipment-history';
import { GetWebhook } from './application/use-cases/get-webhook';
import { ListNotifications } from './application/use-cases/list-notifications';
import { ProcessPendingNotification } from './application/use-cases/process-pending-notification';
import { RegisterEvent } from './application/use-cases/register-event';
import { loadConfig } from './infrastructure/config';
import { createApp } from './infrastructure/http/app';
import { createLogger } from './infrastructure/logger';
import { migrate } from './infrastructure/postgres/migrate';
import { PgUnitOfWork } from './infrastructure/postgres/pg-unit-of-work';
import { createPool } from './infrastructure/postgres/pool';
import { HttpWebhookSender } from './infrastructure/webhook/http-webhook-sender';
import { NotificationWorker } from './infrastructure/worker/notification-worker';
import { createMetricsReader } from './infrastructure/postgres/metrics';
import { startTracing, TracedWebhookSender, tracingMiddleware } from './infrastructure/tracing';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const logger = createLogger(config.LOG_LEVEL);
  const stopTracing = config.TRACING_ENABLED ? startTracing() : async () => {};

  const pool = createPool(config.DATABASE_URL, logger);
  await migrate(pool, 'migrations');

  const unitOfWork = new PgUnitOfWork(pool);
  const clock = { now: () => new Date() };

  const app = createApp({
    registerEvent: new RegisterEvent(unitOfWork, clock),
    getShipmentHistory: new GetShipmentHistory(unitOfWork),
    configureWebhook: new ConfigureWebhook(unitOfWork),
    getWebhook: new GetWebhook(unitOfWork),
    listNotifications: new ListNotifications(unitOfWork),
    logger,
    readMetrics: createMetricsReader(pool),
    tracing: tracingMiddleware(),
  });

  const worker = new NotificationWorker(
    new ProcessPendingNotification(
      unitOfWork,
      new TracedWebhookSender(
        new HttpWebhookSender(config.WEBHOOK_TIMEOUT_MS, config.WEBHOOK_SIGNING_SECRET),
      ),
      clock,
      {
        maxAttempts: config.WEBHOOK_MAX_ATTEMPTS,
        baseDelayMs: config.WEBHOOK_BASE_DELAY_MS,
        maxDelayMs: config.WEBHOOK_MAX_DELAY_MS,
      },
      // The reservation outlives the HTTP timeout with margin
      config.WEBHOOK_TIMEOUT_MS + 30_000,
    ),
    config.WORKER_POLL_INTERVAL_MS,
    logger,
    config.WORKER_CONCURRENCY,
  );
  worker.start();

  const server = app.listen(config.PORT, () => {
    logger.info({ port: config.PORT }, 'server started');
  });

  const shutdown = () => {
    logger.info('shutting down');
    server.close(() => {
      void worker
        .stop()
        .then(() => pool.end())
        .then(stopTracing)
        .then(() => process.exit(0));
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});