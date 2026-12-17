import { Exclude, Expose, Type } from 'class-transformer';

import {
  OutsourcingOrderOrigin,
  OutsourcingOrderStatus,
} from '../../../database/schemas/index.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class PageOutsourcingOrderResDto {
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
  note!: string | null;

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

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
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
