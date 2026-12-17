import { Exclude, Expose, Type } from 'class-transformer';

import {
  FulfillmentType,
  OutboundOrderInvoiceStatus,
  OutboundOrderStatus,
} from '../../../database/schemas/index.js';
import { BusinessPartnerRefResDto } from '../../business-partners/dto/business-partner-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class PageOutboundOrderResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  @Type(() => BusinessPartnerRefResDto)
  partner!: BusinessPartnerRefResDto;

  @Expose()
  @Type(() => Date)
  fulfillmentDate!: Date;

  @Expose()
  fulfillmentType!: FulfillmentType;

  @Expose()
  status!: OutboundOrderStatus;

  @Expose()
  orderCodes!: string[];

  @Expose()
  buyerPoNos!: string[];

  @Expose()
  @Type(() => Number)
  totalQuantity!: number;

  @Expose()
  note!: string | null;

  @Expose()
  invoiceStatus!: OutboundOrderInvoiceStatus;

  @Expose()
  invoiceNo!: string | null;

  @Expose()
  @Type(() => Date)
  invoiceDate!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
