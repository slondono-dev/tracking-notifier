import { ProcessPendingNotification } from '../../application/use-cases/process-pending-notification';
import { Logger } from '../logger';

// Background loops that deliver pending notifications
export class NotificationWorker {
  private running = false;
  private loops: Promise<void>[] = [];

  constructor(
    private readonly processPendingNotification: ProcessPendingNotification,
    private readonly pollIntervalMs: number,
    private readonly logger: Logger,
    private readonly concurrency = 1,
  ) {}

  start(): void {
    this.running = true;
    this.loops = Array.from({ length: this.concurrency }, () => this.run());
  }

  async stop(): Promise<void> {
    this.running = false;
    await Promise.all(this.loops);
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
