import { z } from 'zod';

import { PaymentRequestItemType } from '../../../database/schemas/index.js';

// Dòng chi phí khác và tạm ứng chỉ có `purchaseOrder*` và `amountWithVat`; các field hàng là `null`.
export const paymentRequestItemResSchema = z.object({
  id: z.string(),
  itemType: z.enum(PaymentRequestItemType),
  purchaseOrderId: z.string(),
  purchaseOrderCode: z.string(),
  inventoryReceiptId: z.string().nullable(),
  inventoryReceiptItemId: z.string().nullable(),
  receiptCode: z.string().nullable(),
  supplyCode: z.string().nullable(),
  supplyName: z.string().nullable(),
  unit: z.string().nullable(),
  quotationUnit: z.string().nullable(),
  orderedQty: z.coerce.number().nullable(),
  receivedQty: z.coerce.number().nullable(),
  // Theo ĐVBG nếu dòng PO có.
  billedQuantity: z.coerce.number().nullable(),
  // Kho đã điều chỉnh SL nhập của dòng phiếu.
  isCorrected: z.boolean(),
  // Còn đề nghị thêm được ngoài dòng này.
  unbilledQuantity: z.coerce.number().nullable(),
  unitPrice: z.coerce.number().nullable(),
  lineTotal: z.coerce.number(),
  vatPercent: z.coerce.number().nullable(),
  vatAmount: z.coerce.number(),
  amountWithVat: z.coerce.number(),
});

export type PaymentRequestItemRes = z.infer<typeof paymentRequestItemResSchema>;
