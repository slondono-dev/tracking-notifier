import { Notification, NotificationStatus } from '../../domain/notification';
import { UnitOfWork } from '../ports/unit-of-work';

export class ListNotifications {
  constructor(private readonly unitOfWork: UnitOfWork) {}

  execute(tenantId: string, status?: NotificationStatus): Promise<Notification[]> {
    return this.unitOfWork.run((repos) => repos.notifications.list(tenantId, status));
  }
}