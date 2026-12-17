import { UnitOfWork } from '../ports/unit-of-work';

export class ConfigureWebhook {
  constructor(private readonly unitOfWork: UnitOfWork) {}

  execute(tenantId: string, url: string): Promise<void> {
    return this.unitOfWork.run((repos) => repos.webhooks.save(tenantId, url));
  }
}