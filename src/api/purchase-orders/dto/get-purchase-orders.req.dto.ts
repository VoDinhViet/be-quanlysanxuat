import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { PurchaseOrderStatus } from '../../../database/schemas/index.js';
import {
  BooleanFieldOptional,
  DateFieldOptional,
  EnumFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';
import { PurchaseOrderProgress } from '../purchase-orders.constant.js';

export class GetPurchaseOrdersReqDto extends PageOptionsDto {
  @UUIDFieldOptional({ description: 'Filter theo NCC' })
  readonly supplierId?: string;

  @UUIDFieldOptional({
    description: 'Filter theo báo giá NCC đã sinh ra đơn mua',
  })
  readonly quotationId?: string;

  @EnumFieldOptional(() => PurchaseOrderStatus)
  readonly status?: PurchaseOrderStatus;

  @EnumFieldOptional(() => PurchaseOrderProgress, {
    description:
      'Filter theo tiến độ nhận hàng (5 giá trị, suy từ status + receivedQuantity/orderedQuantity) — độc lập với status (3 giá trị, lọc thẳng cột)',
  })
  readonly progress?: PurchaseOrderProgress;

  @BooleanFieldOptional({
    description:
      'Chỉ PO đã ORDERED và còn hàng chưa nhập đủ (progress=ORDERED hoặc RECEIVING) — độc lập với progress',
  })
  readonly hasRemainingReceipt?: boolean;

  @UUIDFieldOptional({
    description: 'Filter theo đề xuất mua hàng có dòng trong đơn mua',
  })
  readonly purchaseRequestId?: string;

  @StringFieldOptional({
    description: 'Tìm theo tên hoặc mã vật tư trong dòng đơn mua',
  })
  readonly supplyKeyword?: string;

  @DateFieldOptional({ description: 'Filter: orderDate >= startDate' })
  readonly startDate?: Date;

  @DateFieldOptional({ description: 'Filter: orderDate <= endDate' })
  readonly endDate?: Date;
}
