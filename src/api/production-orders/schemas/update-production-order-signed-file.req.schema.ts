import { z } from 'zod';

export const updateProductionOrderSignedFileReqSchema = z.object({
  signedFileId: z
    .uuid()
    .nullable()
    .optional()
    .describe('File ID của bản scan/PDF LSX đã ký — null để xóa file'),
});

export type UpdateProductionOrderSignedFileReq = z.infer<
  typeof updateProductionOrderSignedFileReqSchema
>;
