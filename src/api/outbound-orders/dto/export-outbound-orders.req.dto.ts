import {
  FulfillmentType,
  OutboundOrderInvoiceStatus,
  OutboundOrderStatus,
} from '../../../database/schemas/index.js';
import {
  DateFieldOptional,
  EnumFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class ExportOutboundOrdersReqDto {
  @StringFieldOptional()
  readonly q?: string;

  @UUIDFieldOptional()
  readonly customerId?: string;

  @EnumFieldOptional(() => OutboundOrderStatus)
  readonly status?: OutboundOrderStatus;

  @EnumFieldOptional(() => FulfillmentType)
  readonly fulfillmentType?: FulfillmentType;

  @EnumFieldOptional(() => OutboundOrderInvoiceStatus)
  readonly invoiceStatus?: OutboundOrderInvoiceStatus;

  @DateFieldOptional({ description: 'Filter: fulfillmentDate >= startDate' })
  readonly startDate?: Date;

  @DateFieldOptional({ description: 'Filter: fulfillmentDate <= endDate' })
  readonly endDate?: Date;

  @StringFieldOptional({
    description:
      'Filter: PO của khách hoặc mã đơn hàng (SO) của một dòng trong phiếu',
  })
  readonly poNo?: string;

  @StringFieldOptional({
    description: 'Filter: mã thành phẩm của một dòng trong phiếu',
  })
  readonly itemCode?: string;

  @StringFieldOptional({
    description: 'Filter: tên thành phẩm của một dòng trong phiếu',
  })
  readonly itemName?: string;
}
