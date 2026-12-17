import { z } from 'zod';

import { OrderStatus } from '../../../database/schemas/index.js';

export const exportOrdersReqSchema = z.object({
  orderIds: z
    .union([z.string(), z.array(z.string())], {
      error: 'Danh sách đơn hàng không hợp lệ.',
    })
    .transform((value) =>
      (Array.isArray(value) ? value : value.split(','))
        .map((id) => id.trim())
        .filter(Boolean),
    )
    .pipe(
      z.array(z.uuid()).min(1, 'Vui lòng chọn ít nhất một đơn hàng để xuất.'),
    )
    .optional()
    .describe(
      'Danh sách ID đơn hàng cần xuất; bỏ trống thì xuất mọi đơn khớp bộ lọc bên dưới',
    ),
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      'Bộ lọc như danh sách đơn hàng: mã đơn, PO khách, khách hàng, sản phẩm',
    ),
  partnerId: z.uuid().optional().describe('Bộ lọc: khách hàng'),
  assignedUserId: z
    .uuid()
    .optional()
    .describe('Bộ lọc: nhân viên kinh doanh (users)'),
  status: z.enum(OrderStatus).optional(),
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Bộ lọc: dueDate >= startDate'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Bộ lọc: dueDate <= endDate'),
});

export type ExportOrdersReq = z.infer<typeof exportOrdersReqSchema>;
