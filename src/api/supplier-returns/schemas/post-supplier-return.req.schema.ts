import { z } from 'zod';

export const postSupplierReturnReqSchema = z.object({
  note: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe('Ghi chú xuất trả'),
  fileIds: z
    .array(z.uuid())
    .optional()
    .describe(
      'File ids đính kèm (from POST /files, type=SUPPLIER_RETURN_EVIDENCE)',
    ),
});

export type PostSupplierReturnReq = z.infer<typeof postSupplierReturnReqSchema>;
