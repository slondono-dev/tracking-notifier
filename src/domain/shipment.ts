import { InvalidTransitionError, LateFinalEventError } from './errors';
import { canTransition, isFinalStatus, ShipmentStatus } from './shipment-status';
import { TrackingEvent } from './tracking-event';

export class Shipment {
  constructor(
    readonly tenantId: string,
    readonly trackingNumber: string,
    public currentStatus: ShipmentStatus,
    public lastEventAt: Date,
  ) {}

  // The first event of a tracking number creates the shipment
  static startWith(event: TrackingEvent): Shipment {
    return new Shipment(event.tenantId, event.trackingNumber, event.status, event.occurredAt);
  }

  // Decides what an accepted event does to the shipment
  applyEvent(event: TrackingEvent): void {

    // Rule 1 (ENTREGADA or DEVUELTA) never accepts another event
    if (isFinalStatus(this.currentStatus)) {
      throw new InvalidTransitionError(this.currentStatus, event.status);
    }

    // Rule 2 an event older than the last one arrived late: it goes to the history
    // but does not change the status. A late FINAL event is rejected, because the
    // history would show the shipment moving after ENTREGADA or DEVUELTA
    if (event.occurredAt < this.lastEventAt) {
      if (isFinalStatus(event.status)) {
        throw new LateFinalEventError(event.status);
      }
      return;
    }

    // Rule 3: the transition must be allowed by the table.
    if (!canTransition(this.currentStatus, event.status)) {
      throw new InvalidTransitionError(this.currentStatus, event.status);
    }

    this.currentStatus = event.status;
    this.lastEventAt = event.occurredAt;
  }
}