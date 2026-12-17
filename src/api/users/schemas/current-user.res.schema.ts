import { z } from 'zod';

import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { roleRefResSchema } from './credential.res.schema.js';

export const currentUserBaseResSchema = z.object({
  id: z.string(),
  userId: z.string(),
  username: z.string().nullable(),
  email: z.string().nullable(),
  fullName: z.string(),
  departmentId: z.string(),
  // Avatar của hồ sơ nhân viên liên kết, `null` nếu chưa liên kết
  avatarFile: optionalFileResSchema,
  role: roleRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export const currentUserResSchema = currentUserBaseResSchema.transform(
  renameFileRelation('avatar'),
);

export type CurrentUserRes = z.infer<typeof currentUserResSchema>;
