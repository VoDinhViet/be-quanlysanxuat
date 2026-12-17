import { z } from 'zod';

import { IqcDisposition, IqcResult } from '../../../database/schemas/index.js';

/**
 * Nút "Lưu" duy nhất của trang chi tiết IQC — ghi đè toàn bộ quyết định QC mỗi lần gọi (không
 * phải patch một phần): field vắng mặt nghĩa là xoá, không phải giữ nguyên.
 */
export const confirmIqcReqSchema = z.object({
  inspectionDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe(
      'Thời điểm kiểm thực tế — bỏ trống là giữ nguyên ngày kiểm lúc tạo',
    ),
  result: z.enum(IqcResult).describe('Kết quả QC — QC tự chọn'),
  resultNote: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe('Ghi chú kết quả'),
  qcEvidenceFileIds: z
    .array(z.uuid())
    .optional()
    .describe('File bằng chứng kiểm tra (QC) — thay toàn bộ mỗi lần gọi'),
  disposition: z
    .enum(IqcDisposition)
    .optional()
    .describe(
      'Phương án xử lý — chỉ gửi khi result = FAIL; gửi kèm PASS bị từ chối (400)',
    ),
  sortOkQty: z
    .number()
    .min(0)
    .optional()
    .describe('SL OK khi disposition = SORT'),
  sortNgQty: z
    .number()
    .min(0)
    .optional()
    .describe('SL NG (trả NCC) khi disposition = SORT'),
  dispositionNote: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe('Ghi chú quyết định'),
  dispositionEvidenceFileIds: z
    .array(z.uuid())
    .optional()
    .describe('File bằng chứng quyết định xử lý — thay toàn bộ mỗi lần gọi'),
});

export type ConfirmIqcReq = z.infer<typeof confirmIqcReqSchema>;
