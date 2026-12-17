import { z } from 'zod';

import { BlockingDocumentType } from '../types/purchase-request-archive.type.js';

export const purchaseRequestBlockingDocumentResSchema = z.object({
  type: z.enum(BlockingDocumentType),
  id: z.string(),
  code: z.string(),
});

export type PurchaseRequestBlockingDocumentRes = z.infer<
  typeof purchaseRequestBlockingDocumentResSchema
>;
