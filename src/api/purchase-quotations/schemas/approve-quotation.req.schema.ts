import { z } from 'zod';

import { approveQuotationSelectedSupplierReqSchema } from './approve-quotation-selected-supplier.req.schema.js';

export const approveQuotationReqSchema = z.object({
  selectedSuppliers: z
    .array(approveQuotationSelectedSupplierReqSchema)
    .describe(
      'NCC thắng thầu cho từng vật tư — bắt buộc đủ mọi vật tư của báo giá',
    ),
});

export type ApproveQuotationReq = z.infer<typeof approveQuotationReqSchema>;
