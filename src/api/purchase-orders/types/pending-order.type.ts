import type { Currency } from '../../../database/schemas/index.js';

export type PurchaseOrderPendingLine = {
  purchaseRequestItemId: string;
  quotationItemSupplierId: string;
  quantity: number;
  unitPrice: number | null;
  quotationUnit: string | null;
  quotationQuantity: number | null;
  leadTimeDays: number | null;
  quantityAdjustmentReason: string | null;
};

export type CreatePendingOrdersFromQuotationInput = {
  quotationId: string;
  createdBy: string;
  exchangeRate: number | null;
  pendingOrders: PendingPurchaseOrder[];
};

export type PendingPurchaseOrder = {
  supplierId: string;
  currency: Currency;
  lines: PurchaseOrderPendingLine[];
};

export type PurchaseOrderDraftLine = PurchaseOrderPendingLine;
export type CreateDraftOrdersFromQuotationInput =
  CreatePendingOrdersFromQuotationInput;
