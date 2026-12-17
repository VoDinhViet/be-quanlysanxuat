import { z } from 'zod';

import { UserStatus } from '../../../database/schemas/index.js';

export const exportUsersReqSchema = z.object({
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Tìm theo mã nhân viên, họ tên, email hoặc số điện thoại'),
  status: z.enum(UserStatus).optional().describe('Filter by user status'),
  departmentId: z.uuid().optional().describe('Filter by department id'),
  positionId: z.uuid().optional().describe('Filter by position id'),
});

export type ExportUsersReq = z.infer<typeof exportUsersReqSchema>;
