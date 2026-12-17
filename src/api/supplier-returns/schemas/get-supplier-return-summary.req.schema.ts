import { DateRangeLimitReqDto } from '../../../common/summary/summary.dto.js';
import { EnumFieldOptional } from '../../../decorators/field.decorators.js';
import { InventoryDocumentStatus } from '../../../database/schemas/index.js';
import { SupplierReturnSummaryGroupBy } from '../supplier-returns.constant.js';

export class GetSupplierReturnSummaryReqDto extends DateRangeLimitReqDto {
  @EnumFieldOptional(() => SupplierReturnSummaryGroupBy, {
    description: 'Gom theo trạng thái hoặc theo nhà cung cấp, mặc định status',
  })
  readonly groupBy?: SupplierReturnSummaryGroupBy;

  @EnumFieldOptional(() => InventoryDocumentStatus, {
    description: 'Chỉ tính phiếu trả ở trạng thái này',
  })
  readonly status?: InventoryDocumentStatus;
}
