import { z } from 'zod';

import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const outsourceableBomItemResSchema = z.object({
  code: z.string(),
  name: z.string(),
});

export type OutsourceableBomItemRes = z.infer<
  typeof outsourceableBomItemResSchema
>;

export const outsourceableOperationSnapshotResSchema = z.object({
  operationId: z.string().nullable(),
  code: z.string(),
  name: z.string(),
});

export type OutsourceableOperationSnapshotRes = z.infer<
  typeof outsourceableOperationSnapshotResSchema
>;

export const outsourceableOperationBaseResSchema = z.object({
  productionJobOperationId: z.string(),
  productionJobBomItemId: z.string(),
  itemId: z.string().nullable(),
  job: productionJobRefResSchema,
  bomItem: outsourceableBomItemResSchema,
  operation: outsourceableOperationSnapshotResSchema,
  imageFile: optionalFileResSchema,
  unit: unitRefResSchema.nullable(),
  plannedQuantity: z.coerce.number(),
  sentQuantity: z.coerce.number(),
  remainingQuantity: z.coerce.number(),
});

export const outsourceableOperationResSchema =
  outsourceableOperationBaseResSchema.transform(renameFileRelation('image'));

export type OutsourceableOperationRes = z.infer<
  typeof outsourceableOperationResSchema
>;
