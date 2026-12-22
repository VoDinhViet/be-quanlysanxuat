import { z } from 'zod';

import { IqcResult, OqcDisposition } from '../../../database/schemas/index.js';

export const confirmOqcReqSchema = z.object({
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
    .describe('File bằng chứng kiểm tra (QC)'),
  disposition: z
    .enum(OqcDisposition)
    .optional()
    .describe(
      'Cách xử lý khi FAIL — chỉ có ý nghĩa khi result cuối cùng = FAIL; gửi kèm PASS sẽ bị bỏ qua, không báo lỗi',
    ),
  dispositionNote: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe('Ghi chú xử lý (tuỳ chọn)'),
  dispositionEvidenceFileIds: z
    .array(z.uuid())
    .optional()
    .describe('File bằng chứng quyết định xử lý'),
  okQty: z
    .number()
    .min(0)
    .optional()
    .describe(
      'SL đạt (OK) của lô — bắt buộc khi disposition = SORT hoặc ACCEPT, tổng với ngQty phải bằng SL lô',
    ),
  ngQty: z
    .number()
    .min(0)
    .optional()
    .describe(
      'SL không đạt (NG) của lô — bắt buộc khi disposition = SORT hoặc ACCEPT; SORT > 0 thì tự sinh NCR-NB, ACCEPT nhập kho ngăn NG',
    ),
});

export type ConfirmOqcReq = z.infer<typeof confirmOqcReqSchema>;
