import { z } from 'zod';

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
});

export const productionJobIssueResSchema =
  productionJobIssueBaseResSchema.transform(renameFileRelation('image'));

export type ProductionJobIssueRes = z.infer<typeof productionJobIssueResSchema>;
