import { z } from 'zod';

export const createJobOperationReportReqSchema = z.object({
  completedQuantityDelta: z
    .number()
    .min(0)
    .describe('SL hoàn thành (đạt) cộng thêm lần này'),
  rejectedQuantityDelta: z
    .number()
    .min(0)
    .optional()
    .describe('SL không đạt (NG) cộng thêm lần này'),
  note: z.string().trim().min(1).max(1000).optional().describe('Ghi chú'),
  imageFileIds: z
    .array(z.uuid())
    .optional()
    .describe(
      'File ids ảnh đính kèm (from POST /files, type=PRODUCTION_OPERATION_EVIDENCE)',
    ),
});

export type CreateJobOperationReportReq = z.infer<
  typeof createJobOperationReportReqSchema
>;
