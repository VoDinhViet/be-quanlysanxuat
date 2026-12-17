import { z } from 'zod';

const MAX_DOCUMENT_FILES = 20;

export const updateDocumentFilesReqSchema = z.object({
  fileIds: z
    .array(z.uuid())
    .max(MAX_DOCUMENT_FILES)
    .describe(
      `Toàn bộ file của phiếu sau khi đổi, tối đa ${MAX_DOCUMENT_FILES}; mảng rỗng để bỏ hết`,
    ),
});

export type UpdateDocumentFilesReq = z.infer<
  typeof updateDocumentFilesReqSchema
>;
