import { Exclude, Expose, Type } from 'class-transformer';

import {
  InventoryDocumentStatus,
  InventoryReceiptType,
} from '../../../database/schemas/index.js';

@Exclude()
export class InventoryReceiptRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  status!: InventoryDocumentStatus;

  @Expose()
  receiptType!: InventoryReceiptType;

  @Expose()
  @Type(() => Date)
  receiptDate!: Date;
}
