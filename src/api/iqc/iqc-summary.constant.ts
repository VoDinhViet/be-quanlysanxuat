export const DEFAULT_MIN_INSPECTIONS = 3;
export const MAX_MIN_INSPECTIONS = 100;

export const DEFAULT_FAIL_RATE_SINCE_DAYS = 90;

export const INSPECTION_RATE_MAX_ROWS = 500;

export enum IqcInspectionRateGroupBy {
  DECISION = 'decision',
  DAY = 'day',
  SUPPLIER = 'supplier',
}
