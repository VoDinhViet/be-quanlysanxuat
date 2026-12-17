import { z } from 'zod';

import {
  OperationStatus,
  OperationType,
} from '../../../database/schemas/index.js';

/** Dropdown/picker công đoạn — không phân trang, có trần số dòng ở service. */
export const getOperationOptionsReqSchema = z.object({
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Search on name (accent-insensitive)'),
  type: z.enum(OperationType).optional(),
  status: z.enum(OperationStatus).optional(),
});

export type GetOperationOptionsReq = z.infer<
  typeof getOperationOptionsReqSchema
>;
