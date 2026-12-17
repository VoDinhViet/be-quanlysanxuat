import { z } from 'zod';

// PATCH /iqc/:iqcId — chỉ cho QC sửa ngày kiểm sau khi xác nhận (`result` quyết định PASS/FAIL
// và bị khoá khi đã xác nhận). Cột này NOT NULL nên chỉ đổi ngày, không bao giờ xoá, giống
// confirmIqcReqSchema.
export const updateIqcReqSchema = z.object({
  inspectionDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Thời điểm kiểm thực tế'),
});

export type UpdateIqcReq = z.infer<typeof updateIqcReqSchema>;
