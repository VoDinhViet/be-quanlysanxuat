import { Exclude, Expose, Type } from 'class-transformer';

import {
  InventoryAdjustmentReason,
  InventoryAdjustmentType,
  InventoryDocumentStatus,
} from '../../../database/schemas/index.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { InventoryAdjustmentItemResDto } from './inventory-adjustment-item.res.dto.js';

@Exclude()
export class PageInventoryAdjustmentResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  adjustmentType!: InventoryAdjustmentType;

  @Expose()
  reason!: InventoryAdjustmentReason;

  @Expose()
  status!: InventoryDocumentStatus;

  @Expose()
  @Type(() => Date)
  adjustmentDate!: Date;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => InventoryAdjustmentItemResDto)
  items!: InventoryAdjustmentItemResDto[];

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;
}
