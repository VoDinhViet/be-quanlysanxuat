import { z } from 'zod';

const ngQuantitiesResSchema = z.object({
  operationNgQty: z.coerce.number().describe('NG báo ở công đoạn'),
  oqcNgQty: z.coerce.number().describe('NG của lô OQC kiểm lần đầu'),
  totalNgQty: z.coerce.number().describe('Tổng NG = công đoạn + OQC'),
  ncrNgQty: z.coerce
    .number()
    .describe('SL NG đã chuyển NCR (đối chiếu, không cộng vào tổng)'),
});

export const ngSummaryGroupResSchema = ngQuantitiesResSchema.extend({
  key: z.string(),
  label: z.string(),
});

export type NgSummaryGroupRes = z.infer<typeof ngSummaryGroupResSchema>;

export const ngSummaryResSchema = z.object({
  groups: z.array(ngSummaryGroupResSchema),
  totals: ngQuantitiesResSchema,
});

export type NgSummaryRes = z.infer<typeof ngSummaryResSchema>;
