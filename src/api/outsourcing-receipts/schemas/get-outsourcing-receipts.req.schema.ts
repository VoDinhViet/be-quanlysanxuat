import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';
import { OutsourcingReceiptStatus } from '../../../database/schemas/index.js';

export const getOutsourcingReceiptsReqSchema = pageOptionsSchema.extend({
  outsourcingOrderId: z
    .uuid()
    .optional()
    .describe('Filter theo phiếu gửi (OS-OUT)'),
  supplierId: z.uuid().optional().describe('Filter theo NCC'),
  status: z.enum(OutsourcingReceiptStatus).optional(),
  requiresIqc: z
    .stringbool()
    .optional()
    .describe('Filter theo có yêu cầu QC hay không'),
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: receiptDate >= startDate'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Filter: receiptDate <= endDate'),
});

export type GetOutsourcingReceiptsReq = z.infer<
  typeof getOutsourcingReceiptsReqSchema
>;
