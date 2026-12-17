import { Exclude, Expose, Type } from 'class-transformer';

import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

@Exclude()
export class OutsourcingOrderItemResDto {
  @Expose()
  id!: string;

  @Expose()
  productionJobOperationId!: string | null;

  @Expose()
  productionJobBomItemId!: string | null;

  @Expose()
  operationId!: string | null;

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
  @Type(() => ProductionJobRefResDto)
  productionJob!: ProductionJobRefResDto | null;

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
  plannedQuantity!: number | null;

  @Expose()
  @Type(() => Number)
  sentByOtherOrdersQuantity!: number;

  @Expose()
  @Type(() => Number)
  weight!: number | null;

  @Expose()
  @Type(() => Number)
  area!: number | null;

  @Expose()
  note!: string | null;
}
