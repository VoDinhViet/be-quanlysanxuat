import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import {
  OperationStatus,
  OperationType,
} from '../../../database/schemas/index.js';

export const getOperationsReqSchema = pageOptionsSchema.extend({
  type: z
    .enum(OperationType)
    .optional()
    .describe(
      'Filter by type — e.g. type=OUTSOURCE for the "Gia công ngoài" screen',
    ),
  status: z.enum(OperationStatus).optional(),
});

export type GetOperationsReq = z.infer<typeof getOperationsReqSchema>;
