import { PickType } from '@nestjs/mapped-types';
import { Exclude, Expose, Type } from 'class-transformer';

import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { BusinessPartnerRefResDto } from '../../business-partners/dto/business-partner-ref.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { OrderResDto } from '../../orders/dto/order.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

@Exclude()
class UnfulfilledOrderRefResDto extends PickType(OrderResDto, [
  'id',
  'code',
  'buyerPoNo',
] as const) {}

@Exclude()
export class UnfulfilledOrderItemResDto {
  @Expose()
  orderItemId!: string;

  @Expose()
  @Type(() => BusinessPartnerRefResDto)
  partner!: BusinessPartnerRefResDto;

  @Expose()
  @Type(() => UnfulfilledOrderRefResDto)
  order!: UnfulfilledOrderRefResDto;

  @Expose()
  @Type(() => ProductionJobRefResDto)
  job!: ProductionJobRefResDto | null;

  @Expose()
  @Type(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  @FileField('imageFile')
  image!: FileResDto | null;

  @Expose()
  revision?: string;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto;

  @Expose()
  @Type(() => Number)
  orderedQuantity!: number;

  @Expose()
  @Type(() => Number)
  issuedQuantity!: number;

  @Expose()
  @Type(() => Number)
  onHandQuantity!: number;

  @Expose()
  @Type(() => Number)
  heldQuantity!: number;

  @Expose()
  @Type(() => Number)
  availableQuantity!: number;
}
