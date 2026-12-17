import { z } from 'zod';

export const getReportStatsReqSchema = z.object({
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe(
      'Lọc theo mốc ngày riêng của từng nhóm KPI (approvedAt/dueDate/startedAt/createdAt) — bỏ trống = tính đến hiện tại. Có filter thì mọi field trend/window trả null.',
    ),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Xem mô tả startDate.'),
});

export type GetReportStatsReq = z.infer<typeof getReportStatsReqSchema>;
