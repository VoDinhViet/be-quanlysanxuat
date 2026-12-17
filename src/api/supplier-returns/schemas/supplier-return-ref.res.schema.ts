import { z } from 'zod';

import { InventoryDocumentStatus } from '../../../database/schemas/index.js';

export const supplierReturnRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
  status: z.enum(InventoryDocumentStatus),
});

export type SupplierReturnRefRes = z.infer<typeof supplierReturnRefResSchema>;
