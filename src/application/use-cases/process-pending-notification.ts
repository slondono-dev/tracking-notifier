import { nextRetryDelayMs, RetryPolicy } from '../../domain/retry-policy';
import { Clock } from '../ports/clock';
import { UnitOfWork } from '../ports/unit-of-work';
import { SendResult, WebhookSender } from '../ports/webhook-sender';

export class ProcessPendingNotification {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly sender: WebhookSender,
    private readonly clock: Clock,
    private readonly retryPolicy: RetryPolicy,
  ) {}

  execute(): Promise<boolean> {
    return this.unitOfWork.run(async (repos) => {
      const now = this.clock.now();

      const notification = await repos.notifications.claimNextDue(now);
      if (!notification) {
        return false;
      }

      const url = await repos.webhooks.findUrl(notification.tenantId);
      const event = await repos.events.findById(notification.tenantId, notification.eventId);

      let result: SendResult;
      if (!url) {
        result = { ok: false, error: 'webhook not configured' };
      } else if (!event) {
        result = { ok: false, error: 'event not found' };
      } else {
        result = await this.sender.send(url, event);
      }

      const attempts = notification.attempts + 1;

      if (result.ok) {
        await repos.notifications.markDelivered(notification.id, attempts);
        return true;
      }

      const delayMs = nextRetryDelayMs(attempts, this.retryPolicy);
      if (delayMs === null) {
        await repos.notifications.markFailed(notification.id, attempts, result.error);
      } else {
        const nextAttemptAt = new Date(now.getTime() + delayMs);
        await repos.notifications.scheduleRetry(notification.id, attempts, nextAttemptAt, result.error);
      }
      return true;
    });
  }
}