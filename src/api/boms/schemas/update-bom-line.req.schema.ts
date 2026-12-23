import { z } from 'zod';

import { createBomLineReqSchema } from './create-bom-line.req.schema.js';

export const updateBomLineReqSchema = createBomLineReqSchema
  .omit({ itemId: true })
  .partial();

export type UpdateBomLineReq = z.infer<typeof updateBomLineReqSchema>;
