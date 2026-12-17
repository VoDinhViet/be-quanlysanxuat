import { z } from 'zod';

import { userBaseResSchema } from './user.res.schema.js';

export const userRefResSchema = userBaseResSchema.pick({
  id: true,
  code: true,
  fullName: true,
});

export type UserRefRes = z.infer<typeof userRefResSchema>;
