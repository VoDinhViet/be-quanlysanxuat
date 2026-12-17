import { z } from 'zod';

import { PurchaseLedgerStatus } from '../purchase-ledger.constant.js';

export const exportPurchaseLedgerReqSchema = z.object({
  q: z.string().trim().min(1).optional(),
  purchaseRequestId: z
    .uuid()
    .optional()
    .describe('Filter theo đề xuất mua hàng'),
  itemId: z.uuid().optional().describe('Filter theo vật tư'),
  requesterId: z
    .uuid()
    .optional()
    .describe('Filter theo người đề xuất (users.id)'),
  productionOrderId: z
    .uuid()
    .optional()
    .describe('Filter theo LSX (production order) liên quan'),
  supplierId: z
    .uuid()
    .optional()
    .describe('Filter theo NCC thắng báo giá của dòng'),
  status: z.enum(PurchaseLedgerStatus).optional(),
  hasRemainingQuotation: z
    .stringbool()
    .optional()
    .describe(
      'Chỉ lấy các dòng còn số lượng cần mua (quotedQuantity < quantity)',
    ),
  neededStartDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: neededDate >= neededStartDate'),
  neededEndDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: neededDate <= neededEndDate'),
  createdStartDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: ngày tạo phiếu đề xuất >= createdStartDate'),
  createdEndDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: ngày tạo phiếu đề xuất <= createdEndDate'),
});

export type ExportPurchaseLedgerReq = z.infer<
  typeof exportPurchaseLedgerReqSchema
>;
