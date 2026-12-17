import { z } from 'zod';

import { productionOrderResSchema } from './production-order.res.schema.js';

/** Ref nhẹ cho schema của domain khác. `buyerPoNo` không nằm trên `production_orders`: service nhúng
 * phải tự làm phẳng từ `order.buyerPoNo` (ví dụ `flattenBuyerPoNo` của `purchase-requests`);
 * route không làm phẳng thì field vắng mặt. */
export const productionOrderRefResSchema = productionOrderResSchema
  .pick({ id: true, code: true })
  .extend({ buyerPoNo: z.string().nullish() });

export type ProductionOrderRefRes = z.infer<typeof productionOrderRefResSchema>;
