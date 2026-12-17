import { z } from 'zod';

export const purchaseChainNoteItemResSchema = z.object({
  id: z.string(),
  code: z.string(),
  note: z.string().nullable(),
});

export type PurchaseChainNoteItemRes = z.infer<
  typeof purchaseChainNoteItemResSchema
>;

export const purchaseChainNotesResSchema = z.object({
  purchaseRequests: z.array(purchaseChainNoteItemResSchema),
  quotations: z.array(purchaseChainNoteItemResSchema),
  purchaseOrders: z.array(purchaseChainNoteItemResSchema),
  inventoryReceipts: z.array(purchaseChainNoteItemResSchema),
});

export type PurchaseChainNotesRes = z.infer<typeof purchaseChainNotesResSchema>;
