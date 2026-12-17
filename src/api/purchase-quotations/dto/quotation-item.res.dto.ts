import { Exclude, Expose, Type } from 'class-transformer';

import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { OrderItemRefResDto } from '../../orders/dto/order-item-ref.res.dto.js';
import { QuotationItemAllocationResDto } from './quotation-item-allocation.res.dto.js';
import { QuotationItemSupplierResDto } from './quotation-item-supplier.res.dto.js';

@Exclude()
export class QuotationItemResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => OrderItemRefResDto)
  item!: OrderItemRefResDto;

  @Expose()
  @FileField('imageFile')
  image?: FileResDto | null;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => QuotationItemAllocationResDto)
  allocations!: QuotationItemAllocationResDto[];

  @Expose()
  @Type(() => QuotationItemSupplierResDto)
  suppliers!: QuotationItemSupplierResDto[];
}
