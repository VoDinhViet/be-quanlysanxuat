import { z } from 'zod';

import { positionResSchema } from './position.res.schema.js';

export const positionRefResSchema = positionResSchema.pick({
  id: true,
  code: true,
  name: true,
});

export type PositionRefRes = z.infer<typeof positionRefResSchema>;
