import { Exclude, Expose, Type } from 'class-transformer';

import { PurchaseQuotationStatus } from '../../../database/schemas/index.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { QuotationItemResDto } from './quotation-item.res.dto.js';

@Exclude()
export class QuotationResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  status!: PurchaseQuotationStatus;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => Number)
  exchangeRate!: number | null;

  @Expose()
  @Type(() => QuotationItemResDto)
  items?: QuotationItemResDto[];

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
  cancellerBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  cancelledAt!: Date | null;

  @Expose()
  cancellationReason!: string | null;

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
