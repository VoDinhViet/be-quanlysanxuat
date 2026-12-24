import type { z } from 'zod';

import { getPurchaseOrdersReqSchema } from '../../purchase-orders/schemas/get-purchase-orders.req.schema.js';

export const getReceivablePurchaseOrdersReqSchema =
  getPurchaseOrdersReqSchema.pick({
    page: true,
    limit: true,
    q: true,
    order: true,
    supplyKeyword: true,
  });

export type GetReceivablePurchaseOrdersReq = z.infer<
  typeof getReceivablePurchaseOrdersReqSchema
>;
