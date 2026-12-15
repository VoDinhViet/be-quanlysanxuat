import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import {
  BooleanFieldOptional,
  DateFieldOptional,
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';
import { PurchaseLedgerStatus } from '../purchase-ledger.constant.js';

export class GetPurchaseLedgerReqDto extends PageOptionsDto {
  @UUIDFieldOptional({ description: 'Filter theo đề xuất mua hàng' })
  readonly purchaseRequestId?: string;

  @UUIDFieldOptional({ description: 'Filter theo vật tư' })
  readonly itemId?: string;

  @UUIDFieldOptional({ description: 'Filter theo người đề xuất (users.id)' })
  readonly requesterId?: string;

  @UUIDFieldOptional({
    description: 'Filter theo LSX (production order) liên quan',
  })
  readonly productionOrderId?: string;

  @UUIDFieldOptional({ description: 'Filter theo NCC thắng báo giá của dòng' })
  readonly supplierId?: string;

  @EnumFieldOptional(() => PurchaseLedgerStatus)
  readonly status?: PurchaseLedgerStatus;

  @BooleanFieldOptional({
    description:
      'Chỉ lấy các dòng còn số lượng cần mua (quotedQuantity < quantity)',
  })
  readonly hasRemainingQuotation?: boolean;

  @DateFieldOptional({ description: 'Filter: neededDate >= neededStartDate' })
  readonly neededStartDate?: Date;

  @DateFieldOptional({ description: 'Filter: neededDate <= neededEndDate' })
  readonly neededEndDate?: Date;

  @DateFieldOptional({
    description: 'Filter: ngày tạo phiếu đề xuất >= createdStartDate',
  })
  readonly createdStartDate?: Date;

  @DateFieldOptional({
    description: 'Filter: ngày tạo phiếu đề xuất <= createdEndDate',
  })
  readonly createdEndDate?: Date;
}
