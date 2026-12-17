import { ConfigureWebhook } from './application/use-cases/configure-webhook';
import { GetShipmentHistory } from './application/use-cases/get-shipment-history';
import { GetWebhook } from './application/use-cases/get-webhook';
import { ListNotifications } from './application/use-cases/list-notifications';
import { RegisterEvent } from './application/use-cases/register-event';
import { loadConfig } from './infrastructure/config';
import { createApp } from './infrastructure/http/app';
import { createLogger } from './infrastructure/logger';
import { migrate } from './infrastructure/postgres/migrate';
import { PgUnitOfWork } from './infrastructure/postgres/pg-unit-of-work';
import { createPool } from './infrastructure/postgres/pool';

// Composition root: the only place where the concrete pieces are created and plugged together.
async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const logger = createLogger(config.LOG_LEVEL);

  const pool = createPool(config.DATABASE_URL);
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
  });

  const server = app.listen(config.PORT, () => {
    logger.info({ port: config.PORT }, 'server started');
  });

  // On shutdown, stop taking requests and close the database connections.
  const shutdown = () => {
    logger.info('shutting down');
    server.close(() => {
      void pool.end().then(() => process.exit(0));
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});