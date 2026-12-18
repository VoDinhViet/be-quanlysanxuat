import { z } from 'zod';

import { itemRefResSchema } from './item-ref.res.schema.js';

const blockingDocumentResSchema = z.object({
  id: z.string(),
  code: z.string(),
});

/** Chứng từ đang giữ item, mỗi loại tối đa 20 mã. Rỗng hết thì xoá được. */
export const itemDeleteBlockersResSchema = z.object({
  products: z.array(itemRefResSchema).describe('Sản phẩm có item trong BOM'),
  orders: z.array(blockingDocumentResSchema),
  productionOrders: z.array(blockingDocumentResSchema),
  productionJobs: z
    .array(blockingDocumentResSchema)
    .describe('Job làm item này hoặc có item trong bản chụp BOM'),
});

export type ItemDeleteBlockersRes = z.infer<typeof itemDeleteBlockersResSchema>;
