import {
  NumberField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';

export class CreatePurchaseRequestItemReqDto {
  @UUIDField({ description: 'Id vật tư — bắt buộc type = SUPPLY' })
  readonly itemId!: string;

  @NumberField({ isPositive: true, description: 'SL đề xuất' })
  readonly quantity!: number;

  @StringFieldOptional({ nullable: true, maxLength: 500 })
  readonly note?: string | null;
}
