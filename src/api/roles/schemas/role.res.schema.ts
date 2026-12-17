import { z } from 'zod';

import { PERMISSION_CODES } from '../../../constants/permission.constant.js';

export const roleResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  permissions: z.array(z.enum(PERMISSION_CODES)),
  isSystem: z.boolean(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type RoleRes = z.infer<typeof roleResSchema>;
