import { z } from 'zod';

import {
  ProductionOrderSourceType,
  ProductionOrderStatus,
} from '../../../database/schemas/index.js';
import { orderSummaryResSchema } from '../../orders/schemas/order-summary.res.schema.js';
import { fileResSchema } from '../../files/schemas/file.res.schema.js';
import { productionOrderItemResSchema } from './production-order-item.res.schema.js';

export const productionOrderDetailResSchema = z.object({
  id: z.string(),
  code: z.string().nullable(),
  status: z.enum(ProductionOrderStatus),
  sourceType: z.enum(ProductionOrderSourceType),
  ncrCode: z.string().nullable(),
  ncrId: z.string().nullable(),
  approvedAt: z.coerce.date().nullable(),
  order: orderSummaryResSchema,
  signedFile: fileResSchema.nullable(),
  productionOrderNote: z.string().nullable(),
  // Job của LSX theo luật ngưỡng NG: mức NG cho phép lấy từ NG chấp nhận, không đặt tay ở LSX.
  usesNgThreshold: z.boolean(),
  allowedNgPercent: z.coerce.number().nullable(),
  allowedNgQuantity: z.coerce.number().nullable(),
  items: z.array(productionOrderItemResSchema),
});

export type ProductionOrderDetailRes = z.infer<
  typeof productionOrderDetailResSchema
>;
