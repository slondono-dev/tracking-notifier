import { z } from 'zod';
import { SHIPMENT_STATUSES } from '../../domain/shipment-status';

export const eventBodySchema = z.object({
  eventId: z.uuid(),
  estado: z.enum(SHIPMENT_STATUSES),
  fechaEvento: z.iso.datetime({ offset: true }),
  observacion: z.string().max(500).optional(),
});

export const trackingNumberSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const tenantIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const webhookBodySchema = z.object({
  url: z.url({ protocol: /^https?$/ }),
});

export const notificationsQuerySchema = z.object({
  status: z.enum(['PENDING', 'DELIVERED', 'FAILED']).optional(),
});