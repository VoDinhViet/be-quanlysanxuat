import { z } from 'zod';

import { PaymentRequestStatus } from '../../../database/schemas/index.js';

export const exportPaymentRequestsReqSchema = z.object({
  q: z.string().trim().min(1).optional(),
  poCode: z.string().trim().min(1).optional().describe('Tìm theo mã PO'),
  supplierId: z.uuid().optional().describe('Filter theo NCC'),
  status: z.enum(PaymentRequestStatus).optional(),
  isUrgent: z
    .stringbool()
    .optional()
    .describe('Filter: true = chỉ YCTT gấp, false = chỉ YCTT bình thường'),
  isStaleRejection: z
    .stringbool()
    .optional()
    .describe('Filter: true = chỉ YCTT bị từ chối đã quá hạn gửi lại'),
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: ngày tạo >= startDate'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: ngày tạo <= endDate'),
});

export type ExportPaymentRequestsReq = z.infer<
  typeof exportPaymentRequestsReqSchema
>;
