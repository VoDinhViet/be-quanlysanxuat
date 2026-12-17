import { z } from 'zod';

import {
  InventoryDocumentStatus,
  InventoryReceiptType,
} from '../../../database/schemas/index.js';

export const inventoryReceiptRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
  status: z.enum(InventoryDocumentStatus),
  receiptType: z.enum(InventoryReceiptType),
  receiptDate: z.coerce.date(),
});

export type InventoryReceiptRefRes = z.infer<
  typeof inventoryReceiptRefResSchema
>;
