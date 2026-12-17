import { Exclude, Expose, Type } from 'class-transformer';

import {
  InventoryReferenceType,
  InventoryTransactionType,
} from '../../../database/schemas/index.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class InventoryTransactionResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  type!: InventoryTransactionType;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  referenceType!: InventoryReferenceType;

  @Expose()
  referenceId!: string;

  @Expose()
  @Type(() => Date)
  transactionDate!: Date;

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;
}
