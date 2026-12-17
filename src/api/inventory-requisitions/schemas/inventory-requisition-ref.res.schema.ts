import { z } from 'zod';

export const inventoryRequisitionRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
});

export type InventoryRequisitionRefRes = z.infer<
  typeof inventoryRequisitionRefResSchema
>;
