import { z } from 'zod';

export const inventoryReceiptStatusStatResSchema = z.object({
  receiptType: z.string(),
  status: z.string(),
  receiptCount: z.coerce.number(),
});

export type InventoryReceiptStatusStatRes = z.infer<
  typeof inventoryReceiptStatusStatResSchema
>;
