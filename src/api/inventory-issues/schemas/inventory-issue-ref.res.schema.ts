import { z } from 'zod';

import { inventoryIssueResSchema } from './inventory-issue.res.schema.js';

export const inventoryIssueRefResSchema = inventoryIssueResSchema.pick({
  id: true,
  code: true,
  issueType: true,
});

export type InventoryIssueRefRes = z.infer<typeof inventoryIssueRefResSchema>;
