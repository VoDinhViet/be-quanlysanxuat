import { Exclude, Expose, Type } from 'class-transformer';

import {
  Currency,
  OrderDiscountType,
  OrderStatus,
  PaymentTerm,
} from '../../../database/schemas/index.js';
import { BusinessPartnerBaseResDto } from '../../business-partners/dto/business-partner-base.res.dto.js';
import { PartnerPersonResDto } from '../../business-partners/dto/partner-person.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { OrderFileResDto } from './order-file.res.dto.js';

@Exclude()
export class OrderResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  @Type(() => BusinessPartnerBaseResDto)
  partner!: BusinessPartnerBaseResDto | null;

  @Expose()
  @Type(() => PartnerPersonResDto)
  partnerPerson!: PartnerPersonResDto | null;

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

  @Expose()
  @Type(() => UserRefResDto)
  assignedUser!: UserRefResDto | null;

  @Expose()
  @Type(() => UserRefResDto)
  approverBy!: UserRefResDto | null;

  @Expose()
  @Type(() => UserRefResDto)
  rejecterBy!: UserRefResDto | null;

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Number)
  totalVnd!: number;

  @Expose()
  expired!: boolean;

  @Expose()
  @Type(() => OrderFileResDto)
  files!: OrderFileResDto[];
}
