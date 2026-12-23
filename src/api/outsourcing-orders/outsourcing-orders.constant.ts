import { OutsourcingOrderStatus } from '../../database/schemas/index.js';

export const OUTSOURCING_AWAITING_RETURN_STATUSES: OutsourcingOrderStatus[] = [
  OutsourcingOrderStatus.SENT,
  OutsourcingOrderStatus.PARTIAL,
  OutsourcingOrderStatus.WAITING_QC,
];

export enum OutsourcingOrderSummaryGroupBy {
  STATUS = 'status',
  SUPPLIER = 'supplier',
}
