import { Exclude, Expose } from 'class-transformer';

import {
  ClassField,
  ClassFieldOptional,
  NumberField,
  NumberFieldOptional,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { OutsourcingOrderRefResDto } from '../../outsourcing-orders/dto/outsourcing-order-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

@Exclude()
export class OutsourcingReceiptItemResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @ClassField(() => OutsourcingOrderRefResDto)
  outsourcingOrder!: OutsourcingOrderRefResDto;

  @Expose()
  @StringField({ description: 'Mã part (snapshot từ dòng OS-OUT)' })
  itemCode!: string;

  @Expose()
  @StringField({ description: 'Tên part (snapshot từ dòng OS-OUT)' })
  itemName!: string;

  @Expose()
  @ClassFieldOptional(() => ItemRefResDto, {
    nullable: true,
    description:
      'Vật tư tham khảo — chỉ khi node là SUPPLY; null với node COMPONENT',
  })
  item!: ItemRefResDto | null;

  @Expose()
  @FileField('imageFile', 'Ảnh hình minh họa (node BOM của Job)')
  image!: FileResDto | null;

  @Expose()
  @ClassFieldOptional(() => UnitRefResDto, {
    nullable: true,
    description: 'ĐVT vật tư — chỉ khi node là SUPPLY',
  })
  unit!: UnitRefResDto | null;

  @Expose()
  @StringField({ description: 'Mã công đoạn (theo dòng OS-OUT nguồn)' })
  operationCode!: string;

  @Expose()
  @StringField({ description: 'Tên công đoạn (theo dòng OS-OUT nguồn)' })
  operationName!: string;

  @Expose()
  @NumberField({ description: 'SL nhận dòng này' })
  quantity!: number;

  @Expose()
  @NumberField({ description: 'SL dòng này đã trả NCC (phiếu trả POSTED)' })
  returnedQuantity!: number;

  @Expose()
  @NumberFieldOptional({ nullable: true, description: 'Trọng lượng (kg)' })
  weight!: number | null;

  @Expose()
  @NumberFieldOptional({ nullable: true, description: 'Diện tích (m²)' })
  area!: number | null;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Ghi chú dòng' })
  note!: string | null;
}
