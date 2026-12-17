import { z } from 'zod';

import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { orderItemRefResSchema } from '../../orders/schemas/order-item-ref.res.schema.js';
import { quotationItemAllocationResSchema } from './quotation-item-allocation.res.schema.js';
import { quotationItemSupplierResSchema } from './quotation-item-supplier.res.schema.js';

export const quotationItemBaseResSchema = z.object({
  id: z.string(),
  item: orderItemRefResSchema,
  imageFile: optionalFileResSchema,
  quantity: z.coerce.number(),
  allocations: z.array(quotationItemAllocationResSchema),
  suppliers: z.array(quotationItemSupplierResSchema),
});

export const quotationItemResSchema = quotationItemBaseResSchema.transform(
  renameFileRelation('image'),
);

export type QuotationItemRes = z.infer<typeof quotationItemResSchema>;
