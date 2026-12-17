import { z } from 'zod';

export const updatePaymentRequestNoteReqSchema = z.object({
  note: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .nullable()
    .optional()
    .describe('Ghi chú của yêu cầu thanh toán; null hoặc rỗng để xoá'),
});

export type UpdatePaymentRequestNoteReq = z.infer<
  typeof updatePaymentRequestNoteReqSchema
>;
