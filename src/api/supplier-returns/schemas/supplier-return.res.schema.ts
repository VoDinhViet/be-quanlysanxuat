import { z } from 'zod';

import { fileResSchema } from '../../files/schemas/file.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { supplierReturnBaseResSchema } from './supplier-return-base.res.schema.js';

export const supplierReturnResSchema = supplierReturnBaseResSchema.extend({
  posterBy: userRefResSchema.nullable(),
  postedAt: z.coerce.date().nullable(),
  // Lấy từ `supplier_returns.note`; nếu `null` thì lấy `dispositionNote` của
  // `quality_inspection_results` (lần IQC sinh phiếu, nơi QC ghi lý do khi chọn RETURN/SORT).
  // `null` khi phiếu không sinh từ IQC hoặc không có lý do.
  returnReason: z.string().nullable(),
  postNote: z.string().nullable(),
  files: z.array(fileResSchema),
});

export type SupplierReturnRes = z.infer<typeof supplierReturnResSchema>;
