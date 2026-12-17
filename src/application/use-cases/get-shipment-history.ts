import { ShipmentNotFoundError } from '../../domain/errors';
import { ShipmentStatus } from '../../domain/shipment-status';
import { TrackingEvent } from '../../domain/tracking-event';
import { UnitOfWork } from '../ports/unit-of-work';

export interface ShipmentHistory {
  trackingNumber: string;
  currentStatus: ShipmentStatus;
  events: TrackingEvent[];
}

export class GetShipmentHistory {
  constructor(private readonly unitOfWork: UnitOfWork) {}

  execute(tenantId: string, trackingNumber: string): Promise<ShipmentHistory> {
    return this.unitOfWork.run(async (repos) => {
      // Every lookup includes the tenant, so another tenant's shipment is simply "not found".
      const shipment = await repos.shipments.find(tenantId, trackingNumber);
      if (!shipment) {
        throw new ShipmentNotFoundError(trackingNumber);
      }
      const events = await repos.events.listByShipment(tenantId, trackingNumber);
      return { trackingNumber, currentStatus: shipment.currentStatus, events };
    });
  }
}