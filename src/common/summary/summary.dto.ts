import { SUMMARY_DEFAULT_LIMIT } from './summary.constant.js';

export enum SummaryMetric {
  TOTAL = 'total',
  COUNT = 'count',
}

/** Khoảng ngày `YYYY-MM-DD`, gồm cả hai đầu; thiếu đầu nào thì không giới hạn phía đó. */
export type DateRange = { startDate?: string; endDate?: string };

export function limitOf(
  query: { limit?: number },
  defaultLimit: number = SUMMARY_DEFAULT_LIMIT,
): number {
  return query.limit ?? defaultLimit;
}
