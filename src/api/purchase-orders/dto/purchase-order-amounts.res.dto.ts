import { Exclude, Expose, Type } from 'class-transformer';

import { Currency } from '../../../database/schemas/index.js';

@Exclude()
export class VatByRateResDto {
  @Expose()
  @Type(() => Number)
  vatPercent!: number;

  @Expose()
  @Type(() => Number)
  vatAmount!: number;
}

/** Cách ra tổng tiền PO: tiền hàng + VAT + chi phí khác — dùng chung cho chi tiết PO và chi tiết yêu cầu thanh toán. */
@Exclude()
export class PurchaseOrderAmountsResDto {
  @Expose()
  currency!: Currency;

  @Expose()
  @Type(() => Number)
  exchangeRate!: number;

  @Expose()
  @Type(() => Number)
  subtotal!: number;

  @Expose()
  @Type(() => Number)
  vatAmount!: number;

  @Expose()
  @Type(() => VatByRateResDto)
  vatByRate!: VatByRateResDto[];

  @Expose()
  @Type(() => Number)
  otherCost!: number;

  @Expose()
  otherCostNote!: string | null;

  @Expose()
  @Type(() => Number)
  advancePaymentAmount!: number;

  @Expose()
  advancePaymentNote!: string | null;
}
