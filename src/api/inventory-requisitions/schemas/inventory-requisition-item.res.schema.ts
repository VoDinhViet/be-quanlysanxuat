import { z } from 'zod';

import { roundDecimal } from '../../../common/utils/decimal.js';
import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const inventoryRequisitionItemBaseResSchema = z.object({
  id: z.string(),
  item: itemRefResSchema,
  unit: unitRefResSchema,
  imageFile: optionalFileResSchema,
  quantity: z.coerce.number(),
  // Định mức BOM giữ 6 số lẻ, trả 4 số như số lãnh.
  bomQuantity: z.coerce
    .number()
    .transform((quantity) => roundDecimal(quantity))
    .nullable(),
  issuedQuantity: z.coerce.number().nullable(),
  // Phiếu `APPROVED` chưa xuất: đã trừ vào định mức còn lại.
  awaitingIssueQuantity: z.coerce.number().nullable(),
  onHand: z.coerce.number(),
  reservedQuantity: z.coerce.number(),
  issuableQuantity: z.coerce.number(),
  availableQuantity: z.coerce.number(),
  note: z.string().nullable(),
});

export const inventoryRequisitionItemResSchema =
  inventoryRequisitionItemBaseResSchema.transform(renameFileRelation('image'));

export type InventoryRequisitionItemRes = z.infer<
  typeof inventoryRequisitionItemResSchema
>;
