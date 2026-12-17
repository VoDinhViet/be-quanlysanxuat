/** Bộ lọc danh sách đề xuất theo lưu trữ; mặc định `ACTIVE` để phiếu đã lưu trữ không lẫn vào. */
export enum PurchaseRequestArchiveState {
  ACTIVE = 'ACTIVE',
  ARCHIVABLE = 'ARCHIVABLE',
  ARCHIVED = 'ARCHIVED',
}

export enum BlockingDocumentType {
  QUOTATION = 'QUOTATION',
  PURCHASE_ORDER = 'PURCHASE_ORDER',
}

/** Báo giá hoặc đơn đặt hàng NCC đang giữ dòng của đề xuất, khiến chưa lưu trữ được. */
export type BlockingDocument = {
  type: BlockingDocumentType;
  id: string;
  code: string;
};
