import { z } from 'zod';

import {
  ProductionJobStatus,
  ProductionOrderNcrAction,
} from '../../../database/schemas/index.js';
import { businessPartnerBaseResSchema } from '../../business-partners/schemas/business-partner-base.res.schema.js';
import { itemFileResSchema } from '../../items/schemas/item-file.res.schema.js';
import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';
import { orderSummaryResSchema } from '../../orders/schemas/order-summary.res.schema.js';

export const productionJobDetailResSchema = z.object({
  id: z.string(),
  code: z.string(),
  productionOrderId: z.string(),
  order: orderSummaryResSchema.omit({ partner: true }),
  partner: businessPartnerBaseResSchema.nullable(),
  ncrAction: z.enum(ProductionOrderNcrAction).nullable(),
  ncrId: z.string().nullable(),
  ncrCode: z.string().nullable(),
  itemId: z.string(),
  item: itemRefResSchema,
  unit: unitRefResSchema.nullable(),
  revision: z.string().optional(),
  quantity: z.coerce.number(),
  status: z.enum(ProductionJobStatus),
  startedBy: z.string().nullable(),
  startedAt: z.coerce.date().nullable(),
  snapshotLoadedAt: z.coerce.date().nullable(),
  snapshotEditedAt: z.coerce.date().nullable(),
  operationsApprovedBy: z.string().nullable(),
  operationsApprovedAt: z.coerce.date().nullable(),
  oqcRequestableQuantity: z.coerce.number(),
  productFiles: z.array(itemFileResSchema),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type ProductionJobDetailRes = z.infer<
  typeof productionJobDetailResSchema
>;
