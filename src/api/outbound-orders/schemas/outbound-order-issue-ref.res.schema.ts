import { z } from 'zod';

import { InventoryDocumentStatus } from '../../../database/schemas/index.js';

export const outboundOrderIssueRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
  status: z.enum(InventoryDocumentStatus),
});

export type OutboundOrderIssueRefRes = z.infer<
  typeof outboundOrderIssueRefResSchema
>;
