import { z } from 'zod';

import {
  ProductionJobStatus,
  ProductionOrderNcrAction,
} from '../../../database/schemas/index.js';
import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { businessPartnerBaseResSchema } from '../../business-partners/schemas/business-partner-base.res.schema.js';
import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';

export const productionJobBaseResSchema = z.object({
  id: z.string(),
  code: z.string(),
  orderCode: z.string(),
  buyerPoNo: z.string().nullable(),
  partner: businessPartnerBaseResSchema.nullable(),
  item: itemRefResSchema,
  revision: z.string().optional(),
  imageFile: optionalFileResSchema,
  quantity: z.coerce.number(),
  orderDate: z.coerce.date(),
  dueDate: z.coerce.date().nullable(),
  status: z.enum(ProductionJobStatus),
  ncrAction: z.enum(ProductionOrderNcrAction).nullable(),
});

export const productionJobResSchema = productionJobBaseResSchema.transform(
  renameFileRelation('image'),
);

export type ProductionJobRes = z.infer<typeof productionJobResSchema>;
