import { z } from 'zod';

export const archivePurchaseRequestReqSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .describe(
      'Lý do lưu trữ; ghi luôn làm lý do "Không mua" của các dòng chưa xong',
    ),
});

export type ArchivePurchaseRequestReq = z.infer<
  typeof archivePurchaseRequestReqSchema
>;
