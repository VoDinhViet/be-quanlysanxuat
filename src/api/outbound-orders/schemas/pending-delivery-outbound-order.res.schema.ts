import { z } from 'zod';

export const pendingDeliveryOutboundOrderResSchema = z.object({
  id: z.string(),
  code: z.string(),
  partnerName: z.string(),
  fulfillmentDate: z.string(),
  daysRemaining: z.coerce.number(),
});

export type PendingDeliveryOutboundOrderRes = z.infer<
  typeof pendingDeliveryOutboundOrderResSchema
>;
