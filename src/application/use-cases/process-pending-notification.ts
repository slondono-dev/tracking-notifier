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
    // How long a claimed notification stays reserved. Must be longer than the webhook timeout
    private readonly claimLeaseMs = 60_000,
  ) {}

  async execute(): Promise<boolean> {
    // 1 Claim one due notification and read what is needed to send it (short transaction)
    const now = this.clock.now();
    const claim = await this.unitOfWork.run(async (repos) => {
      const notification = await repos.notifications.claimNextDue(now, new Date(now.getTime() + this.claimLeaseMs));
      if (!notification) {
        return undefined;
      }
      const url = await repos.webhooks.findUrl(notification.tenantId);
      const event = await repos.events.findById(notification.tenantId, notification.eventId);
      return { notification, url, event };
    });
    if (!claim) {
      return false;
    }

    // 2 Send it, outside any transaction
    const { notification, url, event } = claim;
    let result: SendResult;
    if (!url) {
      result = { ok: false, error: 'webhook not configured' };
    } else if (!event) {
      result = { ok: false, error: 'event not found' };
    } else {
      result = await this.sender.send(url, event);
    }

    // 3 Save the result (short transaction)
    const attempts = notification.attempts + 1;
    await this.unitOfWork.run(async (repos) => {
      if (result.ok) {
        await repos.notifications.markDelivered(notification.id, attempts);
        return;
      }
      const delayMs = nextRetryDelayMs(attempts, this.retryPolicy);
      if (delayMs === null) {
        await repos.notifications.markFailed(notification.id, attempts, result.error);
      } else {
        const nextAttemptAt = new Date(this.clock.now().getTime() + delayMs);
        await repos.notifications.scheduleRetry(notification.id, attempts, nextAttemptAt, result.error);
      }
    });
    return true;
  }
}
