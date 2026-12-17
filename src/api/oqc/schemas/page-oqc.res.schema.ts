import { z } from 'zod';

import {
  IqcResult,
  OqcDisposition,
  ProductionOrderNcrAction,
  QualityInspectionStatus,
} from '../../../database/schemas/index.js';
import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { productionJobOperationRefResSchema } from '../../production-jobs/schemas/production-job-operation-ref.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';
import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';
import { oqcBomItemResSchema } from './oqc.res.schema.js';

export const pageOqcBaseResSchema = z.object({
  id: z.string(),
  code: z.string(),
  productionJob: productionJobRefResSchema,
  orderCode: z.string().nullable(),
  buyerPoNo: z.string().nullable(),
  ncrAction: z.enum(ProductionOrderNcrAction).nullable(),
  operation: productionJobOperationRefResSchema,
  bomItem: oqcBomItemResSchema,
  item: itemRefResSchema,
  imageFile: optionalFileResSchema,
  revision: z.string().optional(),
  unit: unitRefResSchema,
  quantity: z.coerce.number(),
  inspectionDate: z.coerce.date(),
  result: z.enum(IqcResult).nullable(),
  status: z.enum(QualityInspectionStatus),
  disposition: z.enum(OqcDisposition).nullable(),
});

export const pageOqcResSchema = pageOqcBaseResSchema.transform(
  renameFileRelation('image'),
);

export type PageOqcRes = z.infer<typeof pageOqcResSchema>;
