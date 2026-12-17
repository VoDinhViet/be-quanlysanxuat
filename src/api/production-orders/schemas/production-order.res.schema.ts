import { z } from 'zod';

import {
  ProductionOrderSourceType,
  ProductionOrderStatus,
} from '../../../database/schemas/index.js';
import { orderSummaryResSchema } from '../../orders/schemas/order-summary.res.schema.js';

export const productionOrderResSchema = z.object({
  id: z.string(),
  code: z.string().nullable(),
  order: orderSummaryResSchema,
  status: z.enum(ProductionOrderStatus),
  sourceType: z.enum(ProductionOrderSourceType),
  ncrCode: z.string().nullable(),
  productionOrderNote: z.string().nullable(),
});

export type ProductionOrderRes = z.infer<typeof productionOrderResSchema>;
