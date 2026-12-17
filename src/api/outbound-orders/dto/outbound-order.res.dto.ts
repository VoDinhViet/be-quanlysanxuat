import { Exclude, Expose, Type } from 'class-transformer';

import {
  FulfillmentType,
  OutboundOrderInvoiceStatus,
  OutboundOrderStatus,
} from '../../../database/schemas/index.js';
import { BusinessPartnerRefResDto } from '../../business-partners/dto/business-partner-ref.res.dto.js';
import { OutboundOrderIssueRefResDto } from './outbound-order-issue-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class OutboundOrderResDto {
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
  note!: string | null;

  @Expose()
  deliveryAddress!: string | null;

  @Expose()
  receiverName!: string | null;

  @Expose()
  receiverPhone!: string | null;

  @Expose()
  vehicle!: string | null;

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

  @Expose()
  @Type(() => UserRefResDto)
  senderBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  sentAt!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  approverBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  approvedAt!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  rejecterBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  rejectedAt!: Date | null;

  @Expose()
  rejectionReason!: string | null;

  @Expose()
  invoiceStatus!: OutboundOrderInvoiceStatus;

  @Expose()
  invoiceNo!: string | null;

  @Expose()
  @Type(() => Date)
  invoiceDate!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  invoicerBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  invoicedAt!: Date | null;

  @Expose()
  @Type(() => OutboundOrderIssueRefResDto)
  inventoryIssue!: OutboundOrderIssueRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
