import { Exclude, Expose, Type } from 'class-transformer';

import {
  Currency,
  OrderDiscountType,
  OrderStatus,
  PaymentTerm,
} from '../../../database/schemas/index.js';
import { BusinessPartnerBaseResDto } from '../../business-partners/dto/business-partner-base.res.dto.js';

@Exclude()
export class OrderBaseResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  @Type(() => BusinessPartnerBaseResDto)
  partner!: BusinessPartnerBaseResDto | null;

  @Expose()
  @Type(() => Date)
  orderDate!: Date;

  @Expose()
  @Type(() => Date)
  dueDate!: Date | null;

  @Expose()
  buyerPoNo!: string | null;

  @Expose()
  consigneeAddress!: string | null;

  @Expose()
  paymentTerm!: PaymentTerm | null;

  @Expose()
  currency!: Currency;

  @Expose()
  @Type(() => Number)
  exchangeRate!: number;

  @Expose()
  status!: OrderStatus;

  @Expose()
  @Type(() => Date)
  approvedAt!: Date | null;

  @Expose()
  @Type(() => Date)
  rejectedAt!: Date | null;

  @Expose()
  rejectionReason!: string | null;

  @Expose()
  @Type(() => Date)
  completedAt!: Date | null;

  @Expose()
  completionReason!: string | null;

  @Expose()
  @Type(() => Number)
  subtotal!: number;

  @Expose()
  discountType!: OrderDiscountType;

  @Expose()
  @Type(() => Number)
  discountValue!: number;

  @Expose()
  @Type(() => Number)
  discountAmount!: number;

  @Expose()
  @Type(() => Number)
  vatPercent!: number;

  @Expose()
  @Type(() => Number)
  vatAmount!: number;

  @Expose()
  @Type(() => Number)
  shippingFee!: number;

  @Expose()
  @Type(() => Number)
  total!: number;

  @Expose()
  note!: string | null;

  @Expose()
  internalNote!: string | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
