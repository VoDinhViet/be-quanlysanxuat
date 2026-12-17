import { z } from 'zod';

import { UnitStatus, UnitType } from '../../../database/schemas/index.js';

export const createUnitReqSchema = z.object({
  code: z.string().trim().min(1).max(50).describe('Unit code, e.g. CAI'),
  name: z.string().trim().min(1).max(100).describe('Unit name, e.g. Cái'),
  type: z
    .enum(UnitType)
    .optional()
    .describe('Defaults to QUANTITY when omitted'),
  status: z
    .enum(UnitStatus)
    .optional()
    .describe('Defaults to ACTIVE when omitted'),
});

export type CreateUnitReq = z.infer<typeof createUnitReqSchema>;
