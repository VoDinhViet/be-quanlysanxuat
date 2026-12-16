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
  NumberField,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { BusinessPartnerRefResDto } from '../../business-partners/dto/business-partner-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class PageOutboundOrderResDto {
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
  @StringField({
    each: true,
    description:
      'Mã đơn hàng nguồn (SO) — 1 phiếu giao gộp được nhiều đơn, rỗng khi chưa có dòng nào',
  })
  orderCodes!: string[];

  @Expose()
  @StringField({
    each: true,
    description:
      'Số PO của khách hàng (orders.buyerPoNo) của các đơn nguồn — bỏ qua đơn chưa nhập PO',
  })
  buyerPoNos!: string[];

  @Expose()
  @NumberField({ description: 'Tổng SL giao (Σ SL mọi dòng của phiếu)' })
  totalQuantity!: number;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Ghi chú' })
  note!: string | null;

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
  creatorBy!: UserRefResDto | null;

  @Expose()
  @DateField()
  createdAt!: Date;

  @Expose()
  @DateField()
  updatedAt!: Date;
}
