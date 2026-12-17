import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import {
  InventoryReferenceType,
  InventoryTransactionType,
  ItemType,
} from '../../../database/schemas/index.js';

export const getInventoryTransactionsReqSchema = pageOptionsSchema.extend({
  itemType: z.enum(ItemType).optional(),
  itemId: z.uuid().optional(),
  type: z.enum(InventoryTransactionType).optional(),
  referenceType: z.enum(InventoryReferenceType).optional(),
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: transactionDate >= startDate'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: transactionDate <= endDate'),
});

export type GetInventoryTransactionsReq = z.infer<
  typeof getInventoryTransactionsReqSchema
>;
