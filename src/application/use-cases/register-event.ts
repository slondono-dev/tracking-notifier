import { EventConflictError } from '../../domain/errors';
import { Shipment } from '../../domain/shipment';
import { assertNotInFuture, isSameEvent, TrackingEvent } from '../../domain/tracking-event';
import { Clock } from '../ports/clock';
import { UnitOfWork } from '../ports/unit-of-work';

export interface RegisterEventResult {
  event: TrackingEvent;
  duplicate: boolean;
}

export class RegisterEvent {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly clock: Clock,
  ) {}

  execute(event: TrackingEvent): Promise<RegisterEventResult> {
    return this.unitOfWork.run(async (repos) => {
      // 1 for lock the shipment so two events for it are never processed at the same time
      const shipment = await repos.shipments.findForUpdate(event.tenantId, event.trackingNumber);

      // 2 Idempotency the same eventId again changes NOTHING
      const existing = await repos.events.findById(event.tenantId, event.eventId);
      if (existing) {
        if (!isSameEvent(existing, event)) {
          throw new EventConflictError(event.eventId);
        }
        return { event: existing, duplicate: true };
      }

      // 3 A date in the future is rejected before touching the shipment
      assertNotInFuture(event, this.clock.now());

      // 4 The domain decides, applyEvent is the heart of the project, and throws if the transition is not allowed
      if (shipment) {
        shipment.applyEvent(event);
        await repos.shipments.save(shipment);
      } else {
        await repos.shipments.save(Shipment.startWith(event));
      }

      // 5 Save the event and  in the same transaction the notification we must
      await repos.events.add(event);
      await repos.notifications.enqueue(event.tenantId, event.eventId, this.clock.now());

      return { event, duplicate: false };
    });
  }
}