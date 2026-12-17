import { z } from 'zod';

export const supplierRepresentativeReqSchema = z.object({
  name: z.string().trim().min(1).max(255).describe('Representative full name'),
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
    .describe('Representative phone number'),
  isPrimary: z
    .boolean()
    .optional()
    .describe('Mark as the primary representative'),
});
