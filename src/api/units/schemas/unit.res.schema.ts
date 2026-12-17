import { z } from 'zod';

import { UnitStatus, UnitType } from '../../../database/schemas/index.js';

export const unitResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  type: z.enum(UnitType),
  status: z.enum(UnitStatus),
  updatedAt: z.coerce.date(),
});

export type UnitRes = z.infer<typeof unitResSchema>;
