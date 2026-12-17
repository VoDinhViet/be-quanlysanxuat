import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import {
  InventoryDocumentStatus,
  InventoryReceiptType,
} from '../../../database/schemas/index.js';

export const getInventoryReceiptsReqSchema = pageOptionsSchema.extend({
  receiptType: z.enum(InventoryReceiptType).optional(),
  status: z.enum(InventoryDocumentStatus).optional(),
  supplierId: z.uuid().optional(),
  partnerId: z.uuid().optional(),
  productionOrderId: z.uuid().optional(),
  productionJobId: z.uuid().optional(),
  purchaseOrderId: z.uuid().optional().describe('Filter theo đơn mua hàng'),
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: receiptDate >= startDate'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: receiptDate <= endDate'),
});

export type GetInventoryReceiptsReq = z.infer<
  typeof getInventoryReceiptsReqSchema
>;
