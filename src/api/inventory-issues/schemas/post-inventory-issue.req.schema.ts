import { z } from 'zod';

export const postInventoryIssueReqSchema = z.object({
  note: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe('Ghi chú xác nhận xuất'),
  fileIds: z
    .array(z.uuid())
    .optional()
    .describe(
      'Ảnh/file bằng chứng (from POST /files, type=INVENTORY_ISSUE_EVIDENCE)',
    ),
});

export type PostInventoryIssueReq = z.infer<typeof postInventoryIssueReqSchema>;
