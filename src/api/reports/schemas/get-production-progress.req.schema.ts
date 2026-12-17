import { z } from 'zod';

export const getProductionProgressReqSchema = z.object({
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe(
      'Lọc theo orders.dueDate của đơn hàng gốc — trùng cột lọc của GET /production-jobs. Bỏ trống = tất cả Job.',
    ),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Xem mô tả startDate.'),
});

export type GetProductionProgressReq = z.infer<
  typeof getProductionProgressReqSchema
>;
