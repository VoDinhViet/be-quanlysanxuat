import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { ProductionJobStatus } from '../../../database/schemas/index.js';

export const getProductionJobsReqSchema = pageOptionsSchema.extend({
  orderId: z.uuid().optional().describe('Filter by source order id'),
  status: z.enum(ProductionJobStatus).optional(),
  statuses: z
    .string()
    .transform((value) => value.split(','))
    .pipe(z.array(z.enum(ProductionJobStatus)))
    .optional(),
  itemId: z.uuid().optional().describe('Filter by item id'),
  partnerId: z.uuid().optional().describe('Filter by business partner id'),
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: order.dueDate >= startDate'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: order.dueDate <= endDate'),
});

export type GetProductionJobsReq = z.infer<typeof getProductionJobsReqSchema>;
