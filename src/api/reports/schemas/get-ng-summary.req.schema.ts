import { z } from 'zod';

export const ngSummaryGroupBys = [
  'PRODUCTION_ORDER',
  'PRODUCTION_JOB',
  'CUSTOMER',
  'MONTH',
  'DEFECT_SOURCE',
] as const;

export type NgSummaryGroupBy = (typeof ngSummaryGroupBys)[number];

export const getNgSummaryReqSchema = z.object({
  startDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Lọc từ ngày phát sinh NG (giờ VN)'),
  endDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .optional()
    .describe('Lọc đến hết ngày phát sinh NG (giờ VN)'),
  customerId: z.uuid().optional().describe('Lọc theo khách hàng của đơn gốc'),
  productionOrderId: z.uuid().optional().describe('Lọc theo LSX'),
  productionJobId: z.uuid().optional().describe('Lọc theo Job'),
  groupBy: z
    .enum(ngSummaryGroupBys)
    .default('PRODUCTION_ORDER')
    .describe('Nhóm kết quả theo LSX, Job, khách, tháng hoặc nguồn NG'),
});

export type GetNgSummaryReq = z.infer<typeof getNgSummaryReqSchema>;
