import { z } from 'zod';

import { PERMISSION_CODES } from '../../../constants/permission.constant.js';

export const permissionActionResSchema = z.object({
  code: z.enum(PERMISSION_CODES),
  action: z.string(),
  label: z.string(),
  description: z.string().optional(),
});

export type PermissionActionRes = z.infer<typeof permissionActionResSchema>;

export const permissionResourceResSchema = z.object({
  resource: z.string(),
  block: z.string(),
  blockLabel: z.string(),
  label: z.string(),
  description: z.string(),
  codes: z.array(z.enum(PERMISSION_CODES)),
  permissions: z.array(permissionActionResSchema),
});

export type PermissionResourceRes = z.infer<typeof permissionResourceResSchema>;
