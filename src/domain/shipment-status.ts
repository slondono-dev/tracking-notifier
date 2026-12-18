// Every status a shipment can have.
export const SHIPMENT_STATUSES = ['CREADA', 'EN_RUTA', 'ENTREGADA', 'DEVUELTA', 'CANCELADA'] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

// For each status, the statuses a shipment is allowed to move to
const ALLOWED_TRANSITIONS: Record<ShipmentStatus, readonly ShipmentStatus[]> = {
  CREADA: ['EN_RUTA', 'ENTREGADA', 'DEVUELTA', 'CANCELADA'],
  EN_RUTA: ['EN_RUTA', 'ENTREGADA', 'DEVUELTA'],

// In this case, the statuses can´t change
  ENTREGADA: [],
  DEVUELTA: [],
  CANCELADA: []
};

export function isFinalStatus(status: ShipmentStatus): boolean {
  return ALLOWED_TRANSITIONS[status].length === 0;
}

export function canTransition(from: ShipmentStatus, to: ShipmentStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}