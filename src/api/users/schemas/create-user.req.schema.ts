import { z } from 'zod';

import { UserGender, UserStatus } from '../../../database/schemas/index.js';
import { createCredentialReqSchema } from './create-credential.req.schema.js';

export const createUserReqSchema = z.object({
  fullName: z.string().trim().min(1).max(255).describe('Full name'),
  gender: z.enum(UserGender),
  dateOfBirth: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .nullable()
    .optional(),
  idNumber: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .nullable()
    .optional()
    .describe('CCCD/CMND number'),
  phoneNumber: z
    .string()
    .trim()
    .min(1)
    .max(30)
    .regex(
      /^\+?\d{8,15}$/,
      'Số điện thoại không hợp lệ — chỉ nhận chữ số (có thể có dấu "+" ở đầu), 8-15 chữ số.',
    )
    .nullable()
    .optional(),
  address: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .nullable()
    .optional()
    .describe('Permanent address'),
  avatarFileId: z
    .uuid()
    .nullable()
    .optional()
    .describe('Avatar file id (from POST /files)'),
  departmentId: z.uuid().describe('Department id'),
  positionId: z.uuid().describe('Position id'),
  hireDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Hire date'),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  status: z.enum(UserStatus).optional(),
  credential: createCredentialReqSchema
    .nullable()
    .optional()
    .describe('Provision an ERP login credential for this user'),
});

export type CreateUserReq = z.infer<typeof createUserReqSchema>;
