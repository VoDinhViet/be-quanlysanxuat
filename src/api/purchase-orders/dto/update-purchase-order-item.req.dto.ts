import {
  NumberFieldOptional,
  StringFieldOptional,
} from '../../../decorators/field.decorators.js';

export class UpdatePurchaseOrderItemReqDto {
  @NumberFieldOptional({ isPositive: true, description: 'SL đặt' })
  readonly quantity?: number;

  @NumberFieldOptional({ isPositive: true, description: 'Đơn giá' })
  readonly unitPrice?: number;

  @NumberFieldOptional({ min: 0, max: 100, description: 'Thuế suất VAT (%)' })
  readonly vatPercent?: number;

  @NumberFieldOptional({
    isPositive: true,
    description: 'SL báo giá theo ĐVBG; chỉ dòng PO có ĐVBG mới sửa được',
  })
  readonly quotationQuantity?: number;

  @StringFieldOptional({
    nullable: true,
    maxLength: 500,
    description: 'Lý do điều chỉnh SL',
  })
  readonly quantityAdjustmentReason?: string | null;
}
