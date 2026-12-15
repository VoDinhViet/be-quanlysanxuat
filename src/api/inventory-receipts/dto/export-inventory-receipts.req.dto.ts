import {
  InventoryDocumentStatus,
  InventoryReceiptType,
} from '../../../database/schemas/index.js';
import {
  DateFieldOptional,
  EnumFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class ExportInventoryReceiptsReqDto {
  @StringFieldOptional()
  readonly q?: string;

  @EnumFieldOptional(() => InventoryReceiptType)
  readonly receiptType?: InventoryReceiptType;

  @EnumFieldOptional(() => InventoryDocumentStatus)
  readonly status?: InventoryDocumentStatus;

  @UUIDFieldOptional()
  readonly supplierId?: string;

  @UUIDFieldOptional()
  readonly customerId?: string;

  @UUIDFieldOptional()
  readonly productionOrderId?: string;

  @UUIDFieldOptional()
  readonly productionJobId?: string;

  @UUIDFieldOptional({ description: 'Filter theo đơn mua hàng' })
  readonly purchaseOrderId?: string;

  @DateFieldOptional({ description: 'Filter: receiptDate >= startDate' })
  readonly startDate?: Date;

  @DateFieldOptional({ description: 'Filter: receiptDate <= endDate' })
  readonly endDate?: Date;
}
