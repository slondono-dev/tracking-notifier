export type NotificationStatus = 'PENDING' | 'DELIVERED' | 'FAILED';

// One webhook delivery owed to a tenant for one accepted event
export interface Notification {
  id: number;
  tenantId: string;
  eventId: string;
  status: NotificationStatus;
  attempts: number;
  nextAttemptAt: Date;
  lastError?: string;
}