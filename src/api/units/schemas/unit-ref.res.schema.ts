import type { z } from 'zod';

import { unitResSchema } from './unit.res.schema.js';

export const unitRefResSchema = unitResSchema.pick({
  id: true,
  code: true,
  name: true,
});

export type UnitRefRes = z.infer<typeof unitRefResSchema>;
