import { DateRangeLimitReqDto } from '../../../common/summary/summary.dto.js';
import { PurchaseOrderStatus } from '../../../database/schemas/index.js';
import { EnumFieldOptional } from '../../../decorators/field.decorators.js';

export class GetPurchaseOrderSupplierValueSummaryReqDto extends DateRangeLimitReqDto {
  @EnumFieldOptional(() => PurchaseOrderStatus, {
    description: 'Trạng thái đơn mua cần cộng giá trị, mặc định ORDERED',
  })
  readonly status?: PurchaseOrderStatus;
}
