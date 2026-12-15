import { Exclude, Expose } from 'class-transformer';

import {
  InventoryReferenceType,
  InventoryTransactionType,
} from '../../../database/schemas/index.js';
import {
  ClassField,
  ClassFieldOptional,
  DateField,
  EnumField,
  NumberField,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class InventoryTransactionResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @ClassField(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  @EnumField(() => InventoryTransactionType)
  type!: InventoryTransactionType;

  @Expose()
  @NumberField({ description: 'Số lượng có dấu — dương là nhập, âm là xuất' })
  quantity!: number;

  @Expose()
  @EnumField(() => InventoryReferenceType)
  referenceType!: InventoryReferenceType;

  @Expose()
  @UUIDField({ description: 'Id phiếu nhập/xuất sinh ra bút toán này' })
  referenceId!: string;

  @Expose()
  @DateField()
  transactionDate!: Date;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  creatorBy!: UserRefResDto | null;

  @Expose()
  @DateField()
  createdAt!: Date;
}
