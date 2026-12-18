// Base class for every business-rule violation, other error type is for bugs o any unexpected situations

export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export class InvalidTransitionError extends DomainError {
  constructor(from: string, to: string) {
    super(
      "INVALID_TRANSITION",
      `A shipment in status ${from} cannot change to ${to}`,
    );
  }
}

// A final status (ENTREGADA or DEVUELTA) that arrives with a date older than the last event:
// accepting it would leave a history where the shipment keeps moving after being final
export class LateFinalEventError extends DomainError {
  constructor(status: string) {
    super(
      "LATE_FINAL_EVENT",
      `A ${status} event cannot be older than the last event of the shipment`,
    );
  }
}

// fechaEvento later than now (plus a small tolerance for clock differences)
export class EventInFutureError extends DomainError {
  constructor() {
    super("EVENT_IN_FUTURE", "fechaEvento cannot be in the future");
  }
}

export class EventConflictError extends DomainError {
  constructor(eventId: string) {
    super(
      "EVENT_CONFLICT",
      `Event ${eventId} was already registered with different data`,
    );
  }
}


export class ShipmentNotFoundError extends DomainError {
  constructor(trackingNumber: string) {
    super("SHIPMENT_NOT_FOUND", `Shipment ${trackingNumber} was not found`);
  }
}
