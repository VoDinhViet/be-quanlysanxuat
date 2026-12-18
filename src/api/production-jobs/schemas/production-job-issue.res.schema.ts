import { z } from 'zod';

import { SuppliedByParty } from '../../../database/schemas/index.js';
import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';

export const productionJobItemResSchema = z.object({
  code: z.string(),
  name: z.string(),
});

export type ProductionJobItemRes = z.infer<typeof productionJobItemResSchema>;

export const productionJobUnitResSchema = z.object({
  code: z.string(),
  name: z.string(),
});

export type ProductionJobUnitRes = z.infer<typeof productionJobUnitResSchema>;

// Một chỗ dùng vật tư trong bản chụp BOM của Job: sản phẩm, công đoạn, SL kế hoạch và bên cấp.
export const productionJobIssueUsageResSchema = z.object({
  id: z.string(),
  productCode: z.string(),
  productRevision: z.string().nullable(),
  operationName: z.string().nullable(),
  plannedQuantity: z.coerce.number(),
  suppliedBy: z.enum(SuppliedByParty).nullable(),
});

export type ProductionJobIssueUsageRes = z.infer<
  typeof productionJobIssueUsageResSchema
>;

export const productionJobIssueBaseResSchema = z.object({
  id: z.string(),
  item: productionJobItemResSchema,
  unit: productionJobUnitResSchema,
  imageFile: optionalFileResSchema,
  onHand: z.coerce.number(),
  availableQuantity: z.coerce.number(),
  requiredQty: z.coerce.number(),
  issuedQuantity: z.coerce.number(),
  remainingQuantity: z.coerce.number(),
  usages: z.array(productionJobIssueUsageResSchema),
});

export const productionJobIssueResSchema =
  productionJobIssueBaseResSchema.transform(renameFileRelation('image'));

export type ProductionJobIssueRes = z.infer<typeof productionJobIssueResSchema>;
