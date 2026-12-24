import { join } from 'node:path';
import {
  type ExcelCellValue,
  type ExcelTemplateColumn,
} from '../../common/utils/excel.js';

export const ORDER_TRACKING_TEMPLATE_PATH = join(
  import.meta.dirname,
  'templates',
  'order-tracking-template.xlsx',
);
export const ORDER_TRACKING_FIRST_DATA_ROW = 5;

const DELIVERY_STATUS_PENDING = 'Chưa giao hàng';
const DELIVERY_STATUS_DELIVERED = 'Đã giao hàng';

export interface OrderItemTracking {
  itemCode: string;
  buyerPoNo: string | null;
  partnerCode: string | null;
  partnerName: string | null;
  itemName: string;
  unitName: string;
  orderedQuantity: number;
  unitPriceVnd: number;
  exchangeRate: number;
  discountPercent: number;
  lineTotalVnd: number;
  orderDate: Date;
  dueDate: Date | null;
  isFullyDelivered: boolean;
  invoiceNumbers: string | null;
  latestInvoiceDate: Date | null;
  note: string | null;
}

const INVOICE_STATUS_ISSUED = 'Đã xuất';
const INVOICE_STATUS_NOT_ISSUED = 'Chưa xuất';
const FRACTIONAL_QUANTITY_FORMAT = '#,##0.####';
const FRACTIONAL_PRICE_FORMAT = '#,##0.## _₫';

function lineTotalFormula(
  tracking: OrderItemTracking,
  rowNumber: number,
): string {
  const quantityTimesPrice = `H${rowNumber}*I${rowNumber}`;

  return tracking.discountPercent > 0
    ? `${quantityTimesPrice}*(1-${tracking.discountPercent}/100)`
    : quantityTimesPrice;
}

function lineTotalCell(
  tracking: OrderItemTracking,
  rowNumber: number,
): ExcelCellValue {
  if (tracking.exchangeRate !== 1) {
    return tracking.lineTotalVnd;
  }

  return {
    formula: lineTotalFormula(tracking, rowNumber),
    result: tracking.lineTotalVnd,
  };
}

export const ORDER_ITEM_TRACKING_COLUMNS: ExcelTemplateColumn<OrderItemTracking>[] =
  [
    {
      value: (_tracking, rowNumber) =>
        rowNumber - ORDER_TRACKING_FIRST_DATA_ROW + 1,
    },
    { value: (tracking) => tracking.itemCode },
    { value: (tracking) => tracking.buyerPoNo },
    { value: (tracking) => tracking.partnerCode },
    { value: (tracking) => tracking.partnerName },
    { value: (tracking) => tracking.itemName },
    { value: (tracking) => tracking.unitName },
    {
      value: (tracking) => tracking.orderedQuantity,
      numFmtOf: (tracking) =>
        Number.isInteger(tracking.orderedQuantity)
          ? undefined
          : FRACTIONAL_QUANTITY_FORMAT,
    },
    {
      value: (tracking) => tracking.unitPriceVnd,
      numFmtOf: (tracking) =>
        Number.isInteger(tracking.unitPriceVnd)
          ? undefined
          : FRACTIONAL_PRICE_FORMAT,
    },
    {
      value: lineTotalCell,
      numFmtOf: (tracking) =>
        Number.isInteger(tracking.lineTotalVnd)
          ? undefined
          : FRACTIONAL_PRICE_FORMAT,
    },
    { value: (tracking) => tracking.orderDate },
    { value: (tracking) => tracking.dueDate },
    {
      value: (tracking) =>
        tracking.isFullyDelivered
          ? DELIVERY_STATUS_DELIVERED
          : DELIVERY_STATUS_PENDING,
    },
    {
      value: (tracking) => {
        if (tracking.invoiceNumbers) return INVOICE_STATUS_ISSUED;
        return INVOICE_STATUS_NOT_ISSUED;
      },
    },
    { value: (tracking) => tracking.invoiceNumbers },
    { value: (tracking) => tracking.latestInvoiceDate },
    { value: (tracking) => tracking.note },
  ];
