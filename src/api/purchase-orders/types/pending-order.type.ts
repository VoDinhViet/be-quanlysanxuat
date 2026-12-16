import type { Currency } from '../../../database/schemas/index.js';

/** Một dòng đơn mua Chờ xác nhận sinh từ một NCC thắng thầu — `quantity` lấy từ dòng **vật tư** của báo
 * giá (`purchase_quotation_items`), `unitPrice` lấy từ dòng **NCC** thắng thầu
 * (`purchase_quotation_item_suppliers`). `quantityAdjustmentReason` lấy từ chính phân bổ
 * (`purchase_quotation_item_allocations`) — 1:1 với dòng PO sinh ra, không cần gộp nhiều lý do.
 * Xem `docs/CODEMAPS/purchasing.md`. */
export type PurchaseOrderPendingLine = {
  purchaseRequestItemId: string;
  quotationItemSupplierId: string;
  quantity: number;
  unitPrice: number | null;
  /** ĐVBG + SL báo giá của phần phân bổ này (PH-135); null khi NCC báo theo đơn vị chính. */
  quotationUnit: string | null;
  quotationQuantity: number | null;
  leadTimeDays: number | null;
  quantityAdjustmentReason: string | null;
};

/** Input của `PurchaseOrdersService.createPendingOrdersFromQuotation` — chỉ dựng được từ
 * `PurchaseQuotationsService.approveQuotation`, nơi duy nhất gom dòng thắng thầu
 * theo NCC. */
export type CreatePendingOrdersFromQuotationInput = {
  quotationId: string;
  createdBy: string;
  /** VND cho 1 USD của phiếu báo giá; null khi phiếu không có giá USD. */
  exchangeRate: number | null;
  pendingOrders: PendingPurchaseOrder[];
};

/** Một đơn sẽ sinh: mỗi NCC thắng thầu một đơn cho mỗi loại tiền NCC đó báo. */
export type PendingPurchaseOrder = {
  supplierId: string;
  currency: Currency;
  lines: PurchaseOrderPendingLine[];
};

// Aliases for backwards compatibility
export type PurchaseOrderDraftLine = PurchaseOrderPendingLine;
export type CreateDraftOrdersFromQuotationInput =
  CreatePendingOrdersFromQuotationInput;
