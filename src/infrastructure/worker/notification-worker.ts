import { ProcessPendingNotification } from '../../application/use-cases/process-pending-notification';
import { Logger } from '../logger';

// Background loop that delivers pending notifications

export class NotificationWorker {
  private running = false;
  private loop: Promise<void> = Promise.resolve();

  constructor(
    private readonly processPendingNotification: ProcessPendingNotification,
    private readonly pollIntervalMs: number,
    private readonly logger: Logger,
  ) {}

  start(): void {
    this.running = true;
    this.loop = this.run();
  }

  async stop(): Promise<void> {
    this.running = false;
    await this.loop;
  }

  private async run(): Promise<void> {
    while (this.running) {
      let processed = false;
      try {
        processed = await this.processPendingNotification.execute();
      } catch (error) {
        
        this.logger.error({ err: error }, 'notification worker error');
      }
      if (!processed) {
        await new Promise((resolve) => setTimeout(resolve, this.pollIntervalMs));
      }
    }
  }
}