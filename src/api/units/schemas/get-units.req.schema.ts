import { z } from 'zod';

import { UnitStatus, UnitType } from '../../../database/schemas/index.js';

export const getUnitsReqSchema = z.object({
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Search on code or name (accent-insensitive)'),
  type: z.enum(UnitType).optional().describe('Filter by unit type'),
  status: z.enum(UnitStatus).optional(),
});

export type GetUnitsReq = z.infer<typeof getUnitsReqSchema>;
