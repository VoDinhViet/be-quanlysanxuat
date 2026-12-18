import { z } from 'zod';

import {
  OperationType,
  ProductionJobBomItemType,
} from '../../../database/schemas/index.js';
import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const productionJobBomOperationResSchema = z.object({
  id: z.string().nullable(),
  operationId: z.string().nullable(),
  code: z.string(),
  name: z.string(),
  type: z.enum(OperationType),
  sortOrder: z.coerce.number(),
  note: z.string().nullable(),
  nextOperationName: z.string().nullable(),
  isReady: z.boolean(),
  plannedQuantity: z.coerce.number(),
  // Mức đầu vào theo luật ngưỡng NG; null ở Job cũ.
  inputQuantity: z.coerce.number().nullable(),
  completedQuantity: z.coerce.number(),
  rejectedQuantity: z.coerce.number(),
  completedDate: z.coerce.date().nullable(),
  manualClosedAt: z.coerce.date().nullable(),
  manualClosedBy: userRefResSchema.nullable(),
  manualCloseReason: z.string().nullable(),
  allowedRejectedQuantity: z.coerce.number().nullable(),
  isRejectedOverAllowance: z.boolean(),
  lastReportedAt: z.coerce.date().nullable(),
  dueDate: z.coerce.date().nullable(),
  createdAt: z.coerce.date().nullable(),
});

export type ProductionJobBomOperationRes = z.infer<
  typeof productionJobBomOperationResSchema
>;

export const productionJobBomItemBaseResSchema = z.object({
  id: z.string(),
  // Item gốc của node để web mở sản phẩm con; NULL với node `COMPONENT` của Job cũ.
  itemId: z.string().nullable(),
  code: z.string(),
  revision: z.string().nullable().optional(),
  name: z.string(),
  itemType: z.enum(ProductionJobBomItemType),
  imageFile: optionalFileResSchema,
  operations: z.array(productionJobBomOperationResSchema),
});

export const productionJobBomItemResSchema =
  productionJobBomItemBaseResSchema.transform(renameFileRelation('image'));

export type ProductionJobBomItemRes = z.infer<
  typeof productionJobBomItemResSchema
>;
