import { OrderStatus } from '../../database/schemas/index.js';

export const DEFAULT_ORDER_RANKING_LIMIT = 10;

export const IN_PRODUCTION_STATUSES: readonly OrderStatus[] = [
  OrderStatus.AWAITING_PRODUCTION,
  OrderStatus.IN_PROGRESS,
];

export const MAX_DUE_WITHIN_DAYS = 30;

export enum OrderValueGroupBy {
  MONTH = 'month',
  PARTNER = 'partner',
  STATUS = 'status',
  SALESPERSON = 'salesperson',
}
