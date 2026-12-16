import { Exclude, Expose } from 'class-transformer';

import {
  FulfillmentType,
  OutboundOrderInvoiceStatus,
  OutboundOrderStatus,
} from '../../../database/schemas/index.js';
import {
  ClassField,
  ClassFieldOptional,
  DateField,
  DateFieldOptional,
  EnumField,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { BusinessPartnerRefResDto } from '../../business-partners/dto/business-partner-ref.res.dto.js';
import { OutboundOrderIssueRefResDto } from './outbound-order-issue-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class OutboundOrderResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Mã phiếu giao hàng' })
  code!: string;

  @Expose()
  @ClassField(() => BusinessPartnerRefResDto)
  partner!: BusinessPartnerRefResDto;

  @Expose()
  @DateField({ description: 'Ngày giao' })
  fulfillmentDate!: Date;

  @Expose()
  @EnumField(() => FulfillmentType)
  fulfillmentType!: FulfillmentType;

  @Expose()
  @EnumField(() => OutboundOrderStatus)
  status!: OutboundOrderStatus;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Ghi chú' })
  note!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Địa chỉ giao hàng' })
  deliveryAddress!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Người nhận' })
  receiverName!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Điện thoại người nhận' })
  receiverPhone!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Phương tiện' })
  vehicle!: string | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  creatorBy!: UserRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  senderBy!: UserRefResDto | null;

  @Expose()
  @DateFieldOptional({ nullable: true })
  sentAt!: Date | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  approverBy!: UserRefResDto | null;

  @Expose()
  @DateFieldOptional({ nullable: true })
  approvedAt!: Date | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  rejecterBy!: UserRefResDto | null;

  @Expose()
  @DateFieldOptional({ nullable: true })
  rejectedAt!: Date | null;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Lý do từ chối' })
  rejectionReason!: string | null;

  @Expose()
  @EnumField(() => OutboundOrderInvoiceStatus)
  invoiceStatus!: OutboundOrderInvoiceStatus;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Số hóa đơn' })
  invoiceNo!: string | null;

  @Expose()
  @DateFieldOptional({ nullable: true, description: 'Ngày xuất hóa đơn' })
  invoiceDate!: Date | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  invoicerBy!: UserRefResDto | null;

  @Expose()
  @DateFieldOptional({ nullable: true })
  invoicedAt!: Date | null;

  @Expose()
  @ClassFieldOptional(() => OutboundOrderIssueRefResDto, { nullable: true })
  inventoryIssue!: OutboundOrderIssueRefResDto | null;

  @Expose()
  @DateField()
  createdAt!: Date;

  @Expose()
  @DateField()
  updatedAt!: Date;
}
