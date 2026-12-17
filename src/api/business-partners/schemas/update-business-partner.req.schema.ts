import { z } from 'zod';

import { PartnerStatus } from '../../../database/schemas/index.js';
import { partnerPersonReqSchema } from './partner-person.req.schema.js';

export const updateBusinessPartnerReqSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe('Business partner name'),
  partnerGroupId: z
    .uuid()
    .optional()
    .describe('Business partner group id (Nhóm KH)'),
  code: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .optional()
    .describe('Business partner code'),
  taxCode: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .nullable()
    .optional()
    .describe('Tax code (Mã số thuế)'),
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
    .optional()
    .describe('Phone number'),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email())
    .nullable()
    .optional()
    .describe('Email'),
  address: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .nullable()
    .optional()
    .describe('Address'),
  note: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .nullable()
    .optional()
    .describe('Note'),
  status: z.enum(PartnerStatus).optional(),
  people: z.array(partnerPersonReqSchema).optional(),
});

export type UpdateBusinessPartnerReq = z.infer<
  typeof updateBusinessPartnerReqSchema
>;
