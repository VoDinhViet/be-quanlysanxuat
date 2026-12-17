import { z } from 'zod';

export const getProductionJobOperationsReqSchema = z.object({
  operationId: z
    .uuid()
    .optional()
    .describe(
      'Chỉ trả BOM item nào chứa đúng công đoạn này (dùng bởi "Thực hiện sản xuất")',
    ),
});

export type GetProductionJobOperationsReq = z.infer<
  typeof getProductionJobOperationsReqSchema
>;
