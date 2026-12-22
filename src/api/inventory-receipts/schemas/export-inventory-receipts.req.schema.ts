import { z } from 'zod';

import {
  InventoryDocumentStatus,
  InventoryReceiptType,
} from '../../../database/schemas/index.js';
import { ReceiptBillingStatus } from '../../payment-requests/payment-requests.billing.query.js';

export const exportInventoryReceiptsReqSchema = z.object({
  q: z.string().trim().min(1).optional(),
  receiptType: z.enum(InventoryReceiptType).optional(),
  status: z.enum(InventoryDocumentStatus).optional(),
  billingStatus: z.enum(ReceiptBillingStatus).optional(),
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

export type ExportInventoryReceiptsReq = z.infer<
  typeof exportInventoryReceiptsReqSchema
>;
