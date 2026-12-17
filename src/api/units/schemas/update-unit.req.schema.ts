import { z } from 'zod';

import { UnitStatus, UnitType } from '../../../database/schemas/index.js';

export const updateUnitReqSchema = z.object({
  code: z.string().trim().min(1).max(50).optional().describe('Unit code'),
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe('Unit name, e.g. Cái'),
  type: z.enum(UnitType).optional(),
  status: z.enum(UnitStatus).optional(),
});

export type UpdateUnitReq = z.infer<typeof updateUnitReqSchema>;
