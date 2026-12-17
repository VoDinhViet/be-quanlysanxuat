import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

/** `q` kế thừa từ `pageOptionsSchema`, lọc được cả khi có lẫn không có `productionJobId`. */
export const getRequisitionLinesReqSchema = pageOptionsSchema.extend({
  productionJobId: z
    .uuid()
    .optional()
    .describe(
      'Job cần lãnh vật tư — có thì khoanh vùng theo định mức BOM của Job',
    ),
});

export type GetRequisitionLinesReq = z.infer<
  typeof getRequisitionLinesReqSchema
>;
