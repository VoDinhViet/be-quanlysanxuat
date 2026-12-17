import { z } from 'zod';

export const approveQuotationSelectedSupplierReqSchema = z.object({
  quotationItemId: z
    .uuid()
    .describe('Id dòng vật tư (purchase_quotation_items)'),
  quotationItemSupplierId: z
    .uuid()
    .describe(
      'Id dòng NCC thắng thầu (purchase_quotation_item_suppliers), phải thuộc đúng quotationItemId',
    ),
});

export type ApproveQuotationSelectedSupplierReq = z.infer<
  typeof approveQuotationSelectedSupplierReqSchema
>;
