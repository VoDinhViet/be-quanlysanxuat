import { z } from 'zod';

import { InventoryAdjustmentType } from '../../../database/schemas/index.js';

export const inventorySupplyImportDocumentResSchema = z.object({
  id: z.string(),
  code: z.string(),
  adjustmentType: z.enum(InventoryAdjustmentType),
  itemCount: z.coerce.number(),
});

export type InventorySupplyImportDocumentRes = z.infer<
  typeof inventorySupplyImportDocumentResSchema
>;

export const inventorySupplyImportResSchema = z.object({
  documents: z.array(inventorySupplyImportDocumentResSchema),
  unchangedCount: z.coerce.number(),
});

export type InventorySupplyImportRes = z.infer<
  typeof inventorySupplyImportResSchema
>;
