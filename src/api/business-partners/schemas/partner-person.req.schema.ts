import { z } from 'zod';

export const partnerPersonReqSchema = z.object({
  id: z
    .uuid()
    .optional()
    .describe(
      'Id of the contact person being edited; omit for a new contact person',
    ),
  name: z.string().trim().min(1).max(255).describe('Contact full name'),
  position: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .nullable()
    .optional()
    .describe('Position/title'),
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
  note: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .nullable()
    .optional()
    .describe('Note'),
  isPrimary: z
    .boolean()
    .optional()
    .describe('Mark as the primary contact person'),
});
