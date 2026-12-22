import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { PurchaseOrderStatus } from '../../../database/schemas/index.js';
import { PurchaseOrderProgress } from '../purchase-orders.constant.js';

export const getPurchaseOrdersReqSchema = pageOptionsSchema.extend({
  supplierId: z.uuid().optional().describe('Filter theo NCC'),
  quotationId: z
    .uuid()
    .optional()
    .describe('Filter theo báo giá NCC đã sinh ra đơn mua'),
  status: z.enum(PurchaseOrderStatus).optional(),
  progress: z
    .enum(PurchaseOrderProgress)
    .optional()
    .describe(
      'Filter theo tiến độ nhận hàng (5 giá trị, suy từ status + receivedQuantity/orderedQuantity) — độc lập với status (3 giá trị, lọc thẳng cột)',
    ),
  hasRemainingReceipt: z
    .stringbool()
    .optional()
    .describe(
      'Chỉ PO đã ORDERED và còn hàng chưa nhập đủ (progress=ORDERED hoặc RECEIVING) — độc lập với progress',
    ),
  isOverdue: z
    .stringbool()
    .optional()
    .describe('Chỉ đơn trễ hạn giao (còn mở, quá ngày giao, chưa nhận đủ)'),
  purchaseRequestId: z
    .uuid()
    .optional()
    .describe('Filter theo đề xuất mua hàng có dòng trong đơn mua'),
  supplyKeyword: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Tìm theo tên hoặc mã vật tư trong dòng đơn mua'),
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: orderDate >= startDate'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: orderDate <= endDate'),
});

export type GetPurchaseOrdersReq = z.infer<typeof getPurchaseOrdersReqSchema>;
