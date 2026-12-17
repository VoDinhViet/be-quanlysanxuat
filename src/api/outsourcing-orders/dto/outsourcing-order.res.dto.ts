import { Exclude, Expose, Type } from 'class-transformer';

import {
  OutsourcingOrderOrigin,
  OutsourcingOrderStatus,
} from '../../../database/schemas/index.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class OutsourcingOrderResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  @Type(() => SupplierRefResDto)
  supplier!: SupplierRefResDto;

  @Expose()
  @Type(() => Date)
  sendDate!: Date;

  @Expose()
  @Type(() => Date)
  expectedReturnDate!: Date | null;

  @Expose()
  origin!: OutsourcingOrderOrigin;

  @Expose()
  status!: OutsourcingOrderStatus;

  @Expose()
  @Type(() => Number)
  totalQuantity!: number;

  @Expose()
  @Type(() => Number)
  receivedQuantity!: number;

  @Expose()
  @Type(() => Number)
  remainingQuantity!: number;

  @Expose()
  hasActiveReceipts!: boolean;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;

  @Expose()
  @Type(() => UserRefResDto)
  posterBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  postedAt!: Date | null;

  @Expose()
  @Type(() => Date)
  submittedAt!: Date | null;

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
}
