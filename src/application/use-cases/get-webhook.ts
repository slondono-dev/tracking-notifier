import { UnitOfWork } from '../ports/unit-of-work';

export class GetWebhook {
  constructor(private readonly unitOfWork: UnitOfWork) {}

  execute(tenantId: string): Promise<string | undefined> {
    return this.unitOfWork.run((repos) => repos.webhooks.findUrl(tenantId));
  }
}