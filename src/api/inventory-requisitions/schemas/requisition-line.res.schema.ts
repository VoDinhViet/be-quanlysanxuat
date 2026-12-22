import { z } from 'zod';

import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { itemRefResSchema } from '../../items/schemas/item-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const requisitionLineBaseResSchema = z.object({
  item: itemRefResSchema,
  unit: unitRefResSchema,
  imageFile: optionalFileResSchema,
  bomQuantity: z.coerce.number().nullable(),
  issuedQuantity: z.coerce.number().nullable(),
  // Phiếu `APPROVED` chưa xuất: đã trừ vào định mức còn lại.
  awaitingIssueQuantity: z.coerce.number().nullable(),
  onHand: z.coerce.number(),
  reservedQuantity: z.coerce.number(),
  issuableQuantity: z.coerce.number(),
  availableQuantity: z.coerce.number(),
  operationQuantity: z.coerce
    .number()
    .nullable()
    .describe(
      'Σ định mức đã bung của vật tư ở công đoạn đang lọc; null khi không lọc công đoạn',
    ),
  suggestedQuantity: z.coerce.number().nullable(),
  remainingBom: z.coerce.number().nullable(),
  isFullyIssued: z.boolean(),
});

export const requisitionLineResSchema = requisitionLineBaseResSchema.transform(
  renameFileRelation('image'),
);

export type RequisitionLineRes = z.infer<typeof requisitionLineResSchema>;
