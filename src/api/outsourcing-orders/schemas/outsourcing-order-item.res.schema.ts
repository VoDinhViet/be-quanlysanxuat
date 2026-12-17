import { z } from 'zod';

import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';
import { productionJobRefResSchema } from '../../production-jobs/schemas/production-job-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const outsourcingOrderItemBaseResSchema = z.object({
  id: z.string(),
  productionJobOperationId: z.string().nullable(),
  productionJobBomItemId: z.string().nullable(),
  operationId: z.string().nullable(),
  itemCode: z.string(),
  itemName: z.string(),
  item: itemRefResSchema.nullable(),
  imageFile: optionalFileResSchema,
  unit: unitRefResSchema.nullable(),
  productionJob: productionJobRefResSchema.nullable(),
  operationCode: z.string(),
  operationName: z.string(),
  quantity: z.coerce.number(),
  receivedQuantity: z.coerce.number(),
  plannedQuantity: z.coerce.number().nullable(),
  sentByOtherOrdersQuantity: z.coerce.number(),
  weight: z.coerce.number().nullable(),
  area: z.coerce.number().nullable(),
  note: z.string().nullable(),
});

export const outsourcingOrderItemResSchema =
  outsourcingOrderItemBaseResSchema.transform(renameFileRelation('image'));

export type OutsourcingOrderItemRes = z.infer<
  typeof outsourcingOrderItemResSchema
>;
