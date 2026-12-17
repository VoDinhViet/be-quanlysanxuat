import { Exclude, Expose, Type } from 'class-transformer';

import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { OutsourcingOrderRefResDto } from '../../outsourcing-orders/dto/outsourcing-order-ref.res.dto.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

/** Dòng popup "chọn hàng cần nhận". `id` là giá trị client gửi lại làm
 * `outsourcingReceiptItemReqSchema.outsourcingOrderItemId`; `weight`/`area` chỉ là mặc định gợi ý từ
 * dòng OS-OUT gốc, client có thể sửa. */
@Exclude()
export class PendingOrderItemResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => OutsourcingOrderRefResDto)
  outsourcingOrder!: OutsourcingOrderRefResDto;

  @Expose()
  @Type(() => SupplierRefResDto)
  supplier!: SupplierRefResDto;

  @Expose()
  jobCode!: string | null;

  @Expose()
  itemCode!: string;

  @Expose()
  itemName!: string;

  @Expose()
  @Type(() => ItemRefResDto)
  item!: ItemRefResDto | null;

  @Expose()
  @FileField('imageFile')
  image!: FileResDto | null;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto | null;

  @Expose()
  operationCode!: string;

  @Expose()
  operationName!: string;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => Number)
  receivedQuantity!: number;

  @Expose()
  @Type(() => Number)
  weight!: number | null;

  @Expose()
  @Type(() => Number)
  area!: number | null;
}
