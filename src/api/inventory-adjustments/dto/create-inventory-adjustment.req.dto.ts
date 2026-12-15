import {
  InventoryAdjustmentReason,
  InventoryAdjustmentType,
} from '../../../database/schemas/index.js';
import {
  ClassField,
  DateField,
  EnumField,
  StringFieldOptional,
} from '../../../decorators/field.decorators.js';
import { InventoryAdjustmentItemReqDto } from './inventory-adjustment-item.req.dto.js';

export class CreateInventoryAdjustmentReqDto {
  @EnumField(() => InventoryAdjustmentType)
  readonly adjustmentType!: InventoryAdjustmentType;

  @EnumField(() => InventoryAdjustmentReason)
  readonly reason!: InventoryAdjustmentReason;

  @DateField({ description: 'Ngày chứng từ' })
  readonly adjustmentDate!: Date;

  @StringFieldOptional({ maxLength: 1000, nullable: true })
  readonly note?: string | null;

  @ClassField(() => InventoryAdjustmentItemReqDto, { each: true, minItems: 1 })
  readonly items!: InventoryAdjustmentItemReqDto[];
}
