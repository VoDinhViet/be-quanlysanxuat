import { z } from 'zod';

export const updateIqcReqSchema = z.object({
  inspectionDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Thời điểm kiểm thực tế'),
});

export type UpdateIqcReq = z.infer<typeof updateIqcReqSchema>;
