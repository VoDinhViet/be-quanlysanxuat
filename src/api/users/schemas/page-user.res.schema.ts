import { z } from 'zod';

import { UserGender, UserStatus } from '../../../database/schemas/index.js';
import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { departmentResSchema } from '../../departments/schemas/department.res.schema.js';
import { positionRefResSchema } from '../../positions/schemas/position-ref.res.schema.js';
import { roleRefResSchema } from './credential.res.schema.js';

export const pageUserBaseResSchema = z.object({
  id: z.string(),
  code: z.string(),
  fullName: z.string(),
  gender: z.enum(UserGender),
  dateOfBirth: z.coerce.date().nullable(),
  idNumber: z.string().nullable(),
  phoneNumber: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  avatarFile: optionalFileResSchema,
  department: departmentResSchema,
  position: positionRefResSchema,
  role: roleRefResSchema.nullable(),
  hireDate: z.coerce.date(),
  note: z.string().nullable(),
  status: z.enum(UserStatus),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export const pageUserResSchema = pageUserBaseResSchema.transform(
  renameFileRelation('avatar'),
);

export type PageUserRes = z.infer<typeof pageUserResSchema>;
