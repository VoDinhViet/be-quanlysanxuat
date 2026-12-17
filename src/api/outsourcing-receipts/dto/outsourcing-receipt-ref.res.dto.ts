import { Exclude, Expose, Type } from 'class-transformer';

import { OutsourcingReceiptStatus } from '../../../database/schemas/index.js';

// Khai riêng thay vì `PickType(OutsourcingReceiptResDto, ...)`: `iqc` và `supplier-returns` nhúng
// ref này, không cần kéo theo DTO phiếu đầy đủ.
@Exclude()
export class OutsourcingReceiptRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  status!: OutsourcingReceiptStatus;

  @Expose()
  @Type(() => Date)
  receiptDate!: Date;

  @Expose()
  requiresIqc!: boolean;
}
