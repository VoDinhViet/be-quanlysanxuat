import { Exclude, Expose, Type } from 'class-transformer';

import { OutsourcingReceiptStatus } from '../../../database/schemas/index.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class PageOutsourcingReceiptResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  @Type(() => SupplierRefResDto)
  supplier!: SupplierRefResDto;

  @Expose()
  @Type(() => Date)
  receiptDate!: Date;

  @Expose()
  requiresIqc!: boolean;

  @Expose()
  status!: OutsourcingReceiptStatus;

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
  returnedQuantity!: number;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
