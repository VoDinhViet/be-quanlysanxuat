import { z } from 'zod';

const MAX_DRAFT_FILES = 500;

export const draftFilesReqSchema = z.object({
  fileIds: z
    .array(z.uuid())
    .max(MAX_DRAFT_FILES)
    .describe(
      `Các file đang nằm trong bản nháp form, tối đa ${MAX_DRAFT_FILES}`,
    ),
});

export type DraftFilesReq = z.infer<typeof draftFilesReqSchema>;
