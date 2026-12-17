import { z } from 'zod';

export const requestJobOqcReqSchema = z.object({
  quantity: z
    .number()
    .positive()
    .optional()
    .describe(
      'SL của lô OQC — bỏ trống = toàn bộ SL đã hoàn thành ở công đoạn cuối mà chưa xin kiểm; tối đa bằng SL đó',
    ),
});

export type RequestJobOqcReq = z.infer<typeof requestJobOqcReqSchema>;
