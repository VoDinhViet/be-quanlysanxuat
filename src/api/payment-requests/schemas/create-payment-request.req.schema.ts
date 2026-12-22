import { z } from 'zod';

import { addPaymentRequestItemsReqSchema } from './add-payment-request-items.req.schema.js';

export const createPaymentRequestReqSchema =
  addPaymentRequestItemsReqSchema.extend({ supplierId: z.uuid() });

export type CreatePaymentRequestReq = z.infer<
  typeof createPaymentRequestReqSchema
>;
