import { SUMMARY_DEFAULT_LIMIT } from './summary.constant.js';

export enum SummaryMetric {
  TOTAL = 'total',
  COUNT = 'count',
}

export type DateRange = { startDate?: string; endDate?: string };

export function limitOf(
  query: { limit?: number },
  defaultLimit: number = SUMMARY_DEFAULT_LIMIT,
): number {
  return query.limit ?? defaultLimit;
}
