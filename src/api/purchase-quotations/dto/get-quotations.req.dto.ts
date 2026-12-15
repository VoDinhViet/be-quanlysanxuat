import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { PurchaseQuotationStatus } from '../../../database/schemas/index.js';
import {
  DateFieldOptional,
  EnumFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class GetQuotationsReqDto extends PageOptionsDto {
  @UUIDFieldOptional({ description: 'Filter theo NCC' })
  readonly supplierId?: string;

  @EnumFieldOptional(() => PurchaseQuotationStatus)
  readonly status?: PurchaseQuotationStatus;

  @UUIDFieldOptional({
    description: 'Filter theo đề xuất mua hàng có dòng trong báo giá',
  })
  readonly purchaseRequestId?: string;

  @UUIDFieldOptional({ description: 'Filter theo người tạo RFQ' })
  readonly createdBy?: string;

  @StringFieldOptional({
    description: 'Tìm theo tên hoặc mã vật tư trong dòng báo giá',
  })
  readonly supplyKeyword?: string;

  @DateFieldOptional({ description: 'Filter: createdAt >= startDate' })
  readonly startDate?: Date;

  @DateFieldOptional({ description: 'Filter: createdAt <= endDate' })
  readonly endDate?: Date;
}
