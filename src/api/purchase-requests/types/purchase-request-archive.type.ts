export enum PurchaseRequestArchiveState {
  ACTIVE = 'ACTIVE',
  ARCHIVABLE = 'ARCHIVABLE',
  ARCHIVED = 'ARCHIVED',
}

export enum BlockingDocumentType {
  QUOTATION = 'QUOTATION',
  PURCHASE_ORDER = 'PURCHASE_ORDER',
}

export type BlockingDocument = {
  type: BlockingDocumentType;
  id: string;
  code: string;
};
