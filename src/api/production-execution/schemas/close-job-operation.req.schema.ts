import { z } from 'zod';

export const closeJobOperationReqSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe(
      'Lý do đóng công đoạn khi SL đạt chưa đủ kế hoạch; Job theo ngưỡng NG không cần',
    ),
});

export type CloseJobOperationReq = z.infer<typeof closeJobOperationReqSchema>;
