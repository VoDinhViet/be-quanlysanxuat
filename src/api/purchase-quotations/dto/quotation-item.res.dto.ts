import { Exclude, Expose } from 'class-transformer';

import {
  ClassField,
  ClassFieldOptional,
  NumberField,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { OrderItemRefResDto } from '../../orders/dto/order-item-ref.res.dto.js';
import { QuotationItemAllocationResDto } from './quotation-item-allocation.res.dto.js';
import { QuotationItemSupplierResDto } from './quotation-item-supplier.res.dto.js';

@Exclude()
export class QuotationItemResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @ClassField(() => OrderItemRefResDto)
  item!: OrderItemRefResDto;

  @Expose()
  @FileField('imageFile', 'Ảnh vật tư')
  image?: FileResDto | null;

  @Expose()
  @NumberField({ description: 'SL báo giá của vật tư — tổng SL các phân bổ' })
  quantity!: number;

  @Expose()
  @ClassField(() => QuotationItemAllocationResDto, { each: true })
  allocations!: QuotationItemAllocationResDto[];

  @Expose()
  @ClassFieldOptional(() => QuotationItemSupplierResDto, { each: true })
  suppliers!: QuotationItemSupplierResDto[];
}
