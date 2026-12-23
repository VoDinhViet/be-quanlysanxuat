export enum TraceStep {
  ORDER = 'order',
  PRODUCTION_ORDER = 'production_order',
  JOB = 'job',
  OPERATION = 'operation',
  OUTSOURCING_ORDER = 'outsourcing_order',
  PURCHASE_REQUEST = 'purchase_request',
  PURCHASE_ORDER = 'purchase_order',
  RECEIPT = 'receipt',
  IQC = 'iqc',
  OQC = 'oqc',
  SUPPLIER_RETURN = 'supplier_return',
  PAYMENT_REQUEST = 'payment_request',
  SUPPLIER = 'supplier',
  BOM = 'bom',
  ITEM = 'item',
  STOCK = 'stock',
}

export const TRACE_STEP_LIMIT = 50;

export const BOM_TREE_LIMIT = 200;

export const TRACE_SUPPLIER_KEYWORD_MAX_LENGTH = 80;
