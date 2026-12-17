import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getOutsourceableOperationsReqSchema = pageOptionsSchema.extend({
  productionJobId: z.uuid().optional().describe('Filter theo Job (LSX)'),
  operationId: z
    .uuid()
    .optional()
    .describe('Filter theo công đoạn (danh mục sống)'),
  excludeOutsourcingOrderId: z
    .uuid()
    .optional()
    .describe(
      'Phiếu OS-OUT đang sửa: SL của chính phiếu này không bị trừ khỏi số còn được gửi',
    ),
});

export type GetOutsourceableOperationsReq = z.infer<
  typeof getOutsourceableOperationsReqSchema
>;
