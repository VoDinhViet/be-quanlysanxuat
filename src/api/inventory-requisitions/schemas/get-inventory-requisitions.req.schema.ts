import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import {
  InventoryRequisitionStatus,
  InventoryRequisitionType,
} from '../../../database/schemas/index.js';

export const getInventoryRequisitionsReqSchema = pageOptionsSchema.extend({
  type: z.enum(InventoryRequisitionType).optional(),
  status: z.enum(InventoryRequisitionStatus).optional(),
  createdBy: z.uuid().optional().describe('Filter theo người tạo (users.id)'),
  productionOrderId: z.uuid().optional().describe('Filter theo LSX'),
  productionJobId: z.uuid().optional().describe('Filter theo Job'),
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Từ ngày (giờ Việt Nam), tính từ 00:00 của ngày này'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Đến ngày (giờ Việt Nam), gồm cả ngày cuối'),
});

export type GetInventoryRequisitionsReq = z.infer<
  typeof getInventoryRequisitionsReqSchema
>;
