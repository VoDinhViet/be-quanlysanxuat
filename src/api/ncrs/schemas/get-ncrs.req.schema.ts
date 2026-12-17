import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { NcrStatus, NcrType } from '../../../database/schemas/index.js';

export const getNcrsReqSchema = pageOptionsSchema.extend({
  status: z.enum(NcrStatus).optional(),
  type: z.enum(NcrType).optional(),
  departmentId: z.uuid().optional().describe('Filter theo bộ phận phát sinh'),
  partnerId: z.uuid().optional().describe('Filter theo khách hàng'),
  productionOrderId: z
    .uuid()
    .optional()
    .describe('Filter theo lệnh sản xuất (LSX) của Job'),
  productionJobId: z.uuid().optional().describe('Filter theo Job'),
  createdStartDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: ngày lập phiếu >= ngày này'),
  createdEndDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: ngày lập phiếu <= ngày này'),
});

export type GetNcrsReq = z.infer<typeof getNcrsReqSchema>;
