import {
  ClassField,
  DateFieldOptional,
  StringFieldOptional,
} from '../../../decorators/field.decorators.js';
import { InventoryReceiptItemReqDto } from './inventory-receipt-item.req.dto.js';

export class UpdateFinishedGoodsReceiptReqDto {
  @DateFieldOptional()
  readonly receiptDate?: Date;

  @StringFieldOptional({
    maxLength: 500,
    nullable: true,
    description: 'PO / Lý do nhập thành phẩm — không được để trống (E293)',
  })
  readonly reason?: string | null;

  @StringFieldOptional({ maxLength: 1000, nullable: true })
  readonly note?: string | null;

  @ClassField(() => InventoryReceiptItemReqDto, { each: true, minItems: 1 })
  readonly items!: InventoryReceiptItemReqDto[];
}
