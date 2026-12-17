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
    super('INVALID_TRANSITION', `A shipment in status ${from} cannot change to ${to}`);
  }
}