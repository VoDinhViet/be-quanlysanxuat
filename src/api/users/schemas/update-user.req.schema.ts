import { z } from 'zod';

import { UserGender, UserStatus } from '../../../database/schemas/index.js';
import { updateCredentialReqSchema } from './update-credential.req.schema.js';

export const updateUserReqSchema = z.object({
  fullName: z.string().trim().min(1).max(255).optional().describe('Full name'),
  gender: z.enum(UserGender).optional(),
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
    .describe('Avatar file id (from POST /files?type=USER_AVATAR)'),
  departmentId: z.uuid().optional().describe('Department id'),
  positionId: z.uuid().optional().describe('Position id'),
  hireDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Hire date'),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
  status: z.enum(UserStatus).optional(),
  credential: updateCredentialReqSchema
    .nullable()
    .optional()
    .describe(
      "Provision or update this user's ERP login credential. Omit entirely to leave the credential untouched",
    ),
});

export type UpdateUserReq = z.infer<typeof updateUserReqSchema>;
