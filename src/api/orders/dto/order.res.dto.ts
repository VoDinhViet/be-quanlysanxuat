import { Exclude, Expose } from 'class-transformer';

import {
  Currency,
  OrderDiscountType,
  OrderStatus,
  PaymentTerm,
} from '../../../database/schemas/index.js';
import {
  BooleanField,
  ClassFieldOptional,
  DateField,
  DateFieldOptional,
  EnumField,
  EnumFieldOptional,
  NumberField,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { BusinessPartnerBaseResDto } from '../../business-partners/dto/business-partner-base.res.dto.js';
import { PartnerPersonResDto } from '../../business-partners/dto/partner-person.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { OrderFileResDto } from './order-file.res.dto.js';

@Exclude()
export class OrderResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Order code' })
  code!: string;

  @Expose()
  @ClassFieldOptional(() => BusinessPartnerBaseResDto, { nullable: true })
  partner!: BusinessPartnerBaseResDto | null;

  @Expose()
  @ClassFieldOptional(() => PartnerPersonResDto, { nullable: true })
  partnerPerson!: PartnerPersonResDto | null;

  @Expose()
  @DateField({ description: 'Ngày đặt hàng' })
  orderDate!: Date;

  @Expose()
  @DateFieldOptional({ nullable: true, description: 'Ngày giao hàng yêu cầu' })
  dueDate!: Date | null;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description:
      'Số PO của khách hàng (user tự nhập) — khác mã đơn nội bộ do hệ thống sinh',
  })
  buyerPoNo!: string | null;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description:
      'Địa chỉ người nhận hàng — có thể khác khách hàng đặt đơn (đại lý/đối tác)',
  })
  consigneeAddress!: string | null;

  @Expose()
  @EnumFieldOptional(() => PaymentTerm, { nullable: true })
  paymentTerm!: PaymentTerm | null;

  @Expose()
  @EnumField(() => Currency)
  currency!: Currency;

  @Expose()
  @NumberField()
  exchangeRate!: number;

  @Expose()
  @EnumField(() => OrderStatus)
  status!: OrderStatus;

  @Expose()
  @DateFieldOptional({ nullable: true })
  approvedAt!: Date | null;

  @Expose()
  @DateFieldOptional({ nullable: true })
  rejectedAt!: Date | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  rejectionReason!: string | null;

  @Expose()
  @DateFieldOptional({
    nullable: true,
    description: 'Thời điểm đơn sang Hoàn thành (giao đủ hoặc bấm tay)',
  })
  completedAt!: Date | null;

  @Expose()
  @StringFieldOptional({
    nullable: true,
    description:
      'Lý do Hoàn thành đơn bằng tay — null khi đơn hoàn thành do giao đủ',
  })
  completionReason!: string | null;

  @Expose()
  @NumberField({ description: 'Tổng tiền hàng — server-computed' })
  subtotal!: number;

  @Expose()
  @EnumField(() => OrderDiscountType)
  discountType!: OrderDiscountType;

  @Expose()
  @NumberField({ description: 'Chiết khấu đơn (input)' })
  discountValue!: number;

  @Expose()
  @NumberField({
    description: 'Chiết khấu đơn quy đổi ra tiền — server-computed',
  })
  discountAmount!: number;

  @Expose()
  @NumberField({ description: 'Thuế VAT (%)' })
  vatPercent!: number;

  @Expose()
  @NumberField({ description: 'Tiền thuế VAT — server-computed' })
  vatAmount!: number;

  @Expose()
  @NumberField({ description: 'Phí vận chuyển' })
  shippingFee!: number;

  @Expose()
  @NumberField({
    description:
      'TỔNG THANH TOÁN — server-computed: subtotal - discountAmount + vatAmount + shippingFee',
  })
  total!: number;

  @Expose()
  @StringFieldOptional({ nullable: true })
  note!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  internalNote!: string | null;

  @Expose()
  @DateField()
  createdAt!: Date;

  @Expose()
  @DateField()
  updatedAt!: Date;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  assignedUser!: UserRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  approverBy!: UserRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  rejecterBy!: UserRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  creatorBy!: UserRefResDto | null;

  @Expose()
  @NumberField({
    description:
      'TỔNG THANH TOÁN quy đổi VND — server-computed: total * exchangeRate',
  })
  totalVnd!: number;

  @Expose()
  @BooleanField({
    description:
      'Derived, not stored: dueDate < now && status not in (COMPLETED, CANCELLED)',
  })
  expired!: boolean;

  @Expose()
  @ClassFieldOptional(() => OrderFileResDto, { each: true })
  files!: OrderFileResDto[];
}
