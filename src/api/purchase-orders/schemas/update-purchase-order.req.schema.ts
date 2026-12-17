import { Currency, PaymentTerm } from '../../../database/schemas/index.js';
import {
  DateFieldOptional,
  EnumFieldOptional,
  NumberFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class UpdatePurchaseOrderReqDto {
  @DateFieldOptional({ description: 'Ngày giao dự kiến' })
  readonly expectedDate?: Date;

  @UUIDFieldOptional({ nullable: true, description: 'Người phụ trách' })
  readonly assignedUserId?: string | null;

  @EnumFieldOptional(() => PaymentTerm, {
    nullable: true,
    description: 'Điều khoản thanh toán',
  })
  readonly paymentTerm?: PaymentTerm | null;

  @StringFieldOptional({ nullable: true, maxLength: 1000 })
  readonly note?: string | null;

  @EnumFieldOptional(() => Currency, {
    description:
      'Đổi tiền tệ thì đơn giá và chi phí khác quy đổi theo tỷ giá; đơn đã ghi tạm ứng thì không đổi được',
  })
  readonly currency?: Currency;

  @NumberFieldOptional({
    min: 0.000001,
    description: 'VND cho 1 USD của đơn USD; đơn VND luôn là 1',
  })
  readonly exchangeRate?: number;

  @NumberFieldOptional({
    min: 0,
    description: 'Chi phí khác của cả đơn, theo tiền tệ đơn',
  })
  readonly otherCost?: number;

  @StringFieldOptional({
    nullable: true,
    maxLength: 255,
    description: 'Diễn giải chi phí khác',
  })
  readonly otherCostNote?: string | null;
}
