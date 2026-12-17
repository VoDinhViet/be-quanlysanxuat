import { Exclude, Expose, Type } from 'class-transformer';

import {
  IqcResult,
  OqcDisposition,
  ProductionOrderNcrAction,
  QualityInspectionStatus,
} from '../../../database/schemas/index.js';
import { ProductionJobOperationRefResDto } from '../../production-jobs/dto/production-job-operation-ref.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { OqcBomItemResDto } from './oqc.res.dto.js';

@Exclude()
export class PageOqcResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  @Type(() => ProductionJobRefResDto)
  productionJob!: ProductionJobRefResDto;

  @Expose()
  orderCode!: string | null;

  @Expose()
  buyerPoNo!: string | null;

  @Expose()
  ncrAction!: ProductionOrderNcrAction | null;

  @Expose()
  @Type(() => ProductionJobOperationRefResDto)
  operation!: ProductionJobOperationRefResDto;

  @Expose()
  @Type(() => OqcBomItemResDto)
  bomItem!: OqcBomItemResDto;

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
  quantity!: number;

  @Expose()
  @Type(() => Date)
  inspectionDate!: Date;

  @Expose()
  result!: IqcResult | null;

  @Expose()
  status!: QualityInspectionStatus;

  @Expose()
  disposition!: OqcDisposition | null;
}
