import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { PurchaseRequestStatus } from '../../../database/schemas/index.js';
import { PurchaseRequestArchiveState } from '../types/purchase-request-archive.type.js';

export const getPurchaseRequestsReqSchema = pageOptionsSchema.extend({
  supplyKeyword: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Tìm theo tên hoặc mã vật tư có trong các dòng của đề xuất'),
  productionOrderId: z
    .uuid()
    .optional()
    .describe('Filter theo LSX (production order) liên quan'),
  productionJobId: z
    .uuid()
    .optional()
    .describe('Filter theo Job đã sinh ra đề xuất'),
  requesterId: z
    .uuid()
    .optional()
    .describe('Filter theo người đề xuất (users.id)'),
  departmentId: z.uuid().optional().describe('Filter theo bộ phận'),
  status: z.enum(PurchaseRequestStatus).optional(),
  archiveState: z
    .enum(PurchaseRequestArchiveState)
    .optional()
    .describe(
      'Lọc theo lưu trữ: ACTIVE (mặc định, bỏ phiếu đã lưu trữ), ARCHIVABLE (đủ điều kiện lưu trữ), ARCHIVED',
    ),
  neededDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: neededDate = ngày này'),
  createdStartDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: createdAt >= createdStartDate'),
  createdEndDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: createdAt <= createdEndDate'),
});

export type GetPurchaseRequestsReq = z.infer<
  typeof getPurchaseRequestsReqSchema
>;
