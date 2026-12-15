import { Exclude, Expose } from 'class-transformer';

import {
  ClassField,
  DateField,
  NumberField,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';

@Exclude()
export class InventoryBalanceResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @ClassField(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  @NumberField({ description: 'Tồn hiện tại' })
  quantity!: number;

  @Expose()
  @NumberField({
    description:
      'Số lượng giữ chỗ — tính động lúc đọc (phiếu lãnh APPROVED + DO PENDING_APPROVAL/PENDING_DELIVERY), không lưu cột riêng',
  })
  reservedQuantity!: number;

  @Expose()
  @DateField()
  updatedAt!: Date;
}
