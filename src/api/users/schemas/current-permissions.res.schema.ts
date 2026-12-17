import { z } from 'zod';

import { PERMISSION_CODES } from '../../../constants/permission.constant.js';

export const currentPermissionsResSchema = z.object({
  permissions: z.array(z.enum(PERMISSION_CODES)),
});

export type CurrentPermissionsRes = z.infer<typeof currentPermissionsResSchema>;
