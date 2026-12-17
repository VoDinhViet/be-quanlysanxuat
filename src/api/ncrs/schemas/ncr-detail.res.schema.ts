import { z } from 'zod';

import {
  NcrCostKind,
  NcrLogAction,
  ProductionOrderNcrAction,
  ProductionOrderStatus,
} from '../../../database/schemas/index.js';
import { fileResSchema } from '../../files/schemas/file.res.schema.js';
import { itemImageRefResSchema } from '../../items/schemas/item-image-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { ncrResSchema } from './ncr.res.schema.js';
import { ncrOqcRefResSchema, ncrRefResSchema } from './ncr-trace.res.schema.js';

export const ncrCostLineResSchema = z.object({
  id: z.string(),
  kind: z.enum(NcrCostKind),
  description: z.string(),
  itemId: z.string().nullable(),
  quantity: z.coerce.number(),
  unitPrice: z.coerce.number(),
  amount: z.coerce.number(),
  isSuggested: z.boolean(),
});

export type NcrCostLineRes = z.infer<typeof ncrCostLineResSchema>;

export const ncrProductionOrderResSchema = z.object({
  id: z.string(),
  code: z.string(),
  ncrAction: z.enum(ProductionOrderNcrAction),
  status: z.enum(ProductionOrderStatus),
});

export type NcrProductionOrderRes = z.infer<typeof ncrProductionOrderResSchema>;

export const ncrLogResSchema = z.object({
  id: z.string(),
  action: z.enum(NcrLogAction),
  content: z.string(),
  performerBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
});

export type NcrLogRes = z.infer<typeof ncrLogResSchema>;

export const ncrDetailResSchema = ncrResSchema.extend({
  // Chi tiết NCR đọc kèm ảnh sản phẩm; danh sách chỉ cần mã và tên.
  item: itemImageRefResSchema,
  reworkOperationIds: z.array(z.string()),
  costLines: z.array(ncrCostLineResSchema),
  totalCost: z.coerce.number(),
  productionOrders: z.array(ncrProductionOrderResSchema),
  logs: z.array(ncrLogResSchema),
  files: z.array(fileResSchema),
  qualityInspection: ncrOqcRefResSchema.nullable(),
  parentNcr: ncrRefResSchema.nullable(),
  childNcrs: z.array(ncrRefResSchema),
  reinspections: z.array(ncrOqcRefResSchema),
});

export type NcrDetailRes = z.infer<typeof ncrDetailResSchema>;
