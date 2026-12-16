import { Exclude, Expose } from 'class-transformer';

import { Currency } from '../../../database/schemas/index.js';
import {
  ClassField,
  EnumField,
  NumberField,
  StringFieldOptional,
} from '../../../decorators/field.decorators.js';

@Exclude()
export class VatByRateResDto {
  @Expose()
  @NumberField({ description: 'Thuế suất (%)' })
  vatPercent!: number;

  @Expose()
  @NumberField({ description: 'Tiền VAT của các dòng cùng thuế suất' })
  vatAmount!: number;
}

/** Cách ra tổng tiền PO: tiền hàng + VAT + chi phí khác — dùng chung cho chi tiết PO và chi tiết yêu cầu thanh toán. */
@Exclude()
export class PurchaseOrderAmountsResDto {
  @Expose()
  @EnumField(() => Currency, { description: 'Tiền tệ của đơn mua' })
  currency!: Currency;

  @Expose()
  @NumberField({ description: 'Tỷ giá quy VND của đơn mua; VND = 1' })
  exchangeRate!: number;

  @Expose()
  @NumberField({
    description: 'Tiền hàng chưa thuế (Σ thành tiền các dòng)',
  })
  subtotal!: number;

  @Expose()
  @NumberField({ description: 'Tiền VAT = Σ tiền VAT các dòng' })
  vatAmount!: number;

  @Expose()
  @ClassField(() => VatByRateResDto, {
    each: true,
    description: 'Tiền VAT cộng theo từng thuế suất, để đối chiếu hoá đơn',
  })
  vatByRate!: VatByRateResDto[];

  @Expose()
  @NumberField({ description: 'Chi phí khác (vận chuyển, bốc xếp...)' })
  otherCost!: number;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description: 'Diễn giải chi phí khác',
  })
  otherCostNote!: string | null;

  @Expose()
  @NumberField({
    description:
      'Tiền đã tạm ứng/thanh toán trước cho NCC — trừ vào tổng tiền khi ra số còn phải thanh toán',
  })
  advancePaymentAmount!: number;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description: 'Diễn giải tạm ứng (vd: chuyển khoản đợt 1 ngày …)',
  })
  advancePaymentNote!: string | null;
}
