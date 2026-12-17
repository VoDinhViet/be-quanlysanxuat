import { z } from 'zod';

import { InventoryDocumentStatus } from '../../../database/schemas/index.js';
import { inventoryReceiptRefResSchema } from '../../inventory-receipts/schemas/inventory-receipt-ref.res.schema.js';
import { iqcRefResSchema } from '../../iqc/schemas/iqc-ref.res.schema.js';
import { itemUnitRefResSchema } from '../../items/schemas/item-unit-ref.res.schema.js';
import { outsourcingReceiptRefResSchema } from '../../outsourcing-receipts/schemas/outsourcing-receipt-ref.res.schema.js';
import { purchaseOrderRefResSchema } from '../../purchase-orders/schemas/purchase-order-ref.res.schema.js';
import { supplierRefResSchema } from '../../suppliers/schemas/supplier-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';

export const supplierReturnBaseResSchema = z.object({
  id: z.string(),
  code: z.string(),
  itemCode: z.string(),
  itemName: z.string(),
  item: itemUnitRefResSchema.nullable(),
  quantity: z.coerce.number(),
  supplier: supplierRefResSchema,
  purchaseOrder: purchaseOrderRefResSchema.nullable(),
  inventoryReceipt: inventoryReceiptRefResSchema.nullable(),
  outsourcingReceipt: outsourcingReceiptRefResSchema.nullable(),
  iqc: iqcRefResSchema.nullable(),
  note: z.string().nullable(),
  status: z.enum(InventoryDocumentStatus),
  returnDate: z.coerce.date(),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type SupplierReturnBaseRes = z.infer<typeof supplierReturnBaseResSchema>;
