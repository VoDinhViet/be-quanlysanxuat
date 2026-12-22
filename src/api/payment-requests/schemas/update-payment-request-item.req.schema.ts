import { z } from 'zod';

import { paymentRequestItemReqSchema } from './payment-request-item.req.schema.js';

export const updatePaymentRequestItemReqSchema =
  paymentRequestItemReqSchema.pick({ billedQuantity: true });

export type UpdatePaymentRequestItemReq = z.infer<
  typeof updatePaymentRequestItemReqSchema
>;
