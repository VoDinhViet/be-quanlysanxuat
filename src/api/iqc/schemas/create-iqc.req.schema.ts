import { z } from 'zod';

import { IqcDisposition, IqcResult } from '../../../database/schemas/index.js';

export const createIqcReqSchema = z.object({
  inventoryReceiptId: z
    .uuid()
    .optional()
    .describe('Phiếu nhập kho liên quan (nếu có)'),
  purchaseOrderId: z.uuid().optional().describe('PO liên quan (nếu có)'),
  supplierId: z.uuid().describe('Nhà cung cấp'),
  itemId: z.uuid().describe('Vật tư được kiểm'),
  quantity: z.number().positive().describe('Số lượng kiểm'),
  inspectionDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Ngày kiểm'),
  result: z
    .enum(IqcResult)
    .optional()
    .describe('Kết quả QC — bỏ trống = tạo dòng chưa kiểm (NOT_INSPECTED)'),
  disposition: z
    .enum(IqcDisposition)
    .optional()
    .describe(
      'Quyết định xử lý — chỉ gửi khi result = FAIL. Bỏ trống = Chờ xử lý.',
    ),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe('Lý do kiểm — dùng khi không có PO'),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
});

export type CreateIqcReq = z.infer<typeof createIqcReqSchema>;
