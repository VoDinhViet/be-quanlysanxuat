import { Exclude, Expose, Type } from 'class-transformer';

import { OutsourcingOrderStatus } from '../../../database/schemas/index.js';

// Khai riêng thay vì `PickType(OutsourcingOrderResDto, ...)`: DTO dòng OS-IN
// (`OutsourcingReceiptItemResDto`, `PendingOrderItemResDto`) nhúng ref này, chỉ cần vài field.
@Exclude()
export class OutsourcingOrderRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  status!: OutsourcingOrderStatus;

  @Expose()
  @Type(() => Date)
  sendDate!: Date;
}
