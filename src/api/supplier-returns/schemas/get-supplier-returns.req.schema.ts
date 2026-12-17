import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { InventoryDocumentStatus } from '../../../database/schemas/index.js';

export const getSupplierReturnsReqSchema = pageOptionsSchema.extend({
  supplyKeyword: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Tìm theo tên hoặc mã vật tư'),
  supplierId: z.uuid().optional().describe('Filter theo NCC'),
  poCode: z.string().trim().min(1).optional().describe('Tìm theo mã PO'),
  iqcCode: z.string().trim().min(1).optional().describe('Tìm theo mã IQC'),
  nkCode: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Tìm theo mã phiếu nhập kho'),
  status: z.enum(InventoryDocumentStatus).optional(),
});

export type GetSupplierReturnsReq = z.infer<typeof getSupplierReturnsReqSchema>;
