import { z } from 'zod';

export const requestNcrOqcReqSchema = z.object({
  quantity: z
    .number()
    .positive()
    .optional()
    .describe('SL kiểm lại — mặc định = SL sửa chữa + làm mới'),
});

export type RequestNcrOqcReq = z.infer<typeof requestNcrOqcReqSchema>;
