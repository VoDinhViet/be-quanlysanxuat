import {
  ClassField,
  DateField,
  StringField,
  StringFieldOptional,
} from '../../../decorators/field.decorators.js';
import { InventoryReceiptItemReqDto } from './inventory-receipt-item.req.dto.js';

export class CreateFinishedGoodsReceiptReqDto {
  @DateField({ description: 'Ngày chứng từ' })
  readonly receiptDate!: Date;

  @StringField({
    maxLength: 500,
    description: 'PO / Lý do nhập thành phẩm (nhập từ khác)',
  })
  readonly reason!: string;

  @StringFieldOptional({ maxLength: 1000, nullable: true })
  readonly note?: string | null;

  @ClassField(() => InventoryReceiptItemReqDto, { each: true, minItems: 1 })
  readonly items!: InventoryReceiptItemReqDto[];
}
