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
