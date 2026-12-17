import { Exclude, Expose, Type } from 'class-transformer';

import {
  IqcResult,
  OqcDisposition,
  QualityInspectionStatus,
} from '../../../database/schemas/index.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { QcFileResDto } from '../../iqc/dto/qc-file.res.dto.js';
import { ProductionJobOperationRefResDto } from '../../production-jobs/dto/production-job-operation-ref.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { NcrRefResDto } from '../../ncrs/dto/ncr-trace.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class OqcBomItemResDto {
  @Expose()
  code!: string;

  @Expose()
  name!: string;
}

@Exclude()
export class OqcResDto {
  @Expose()
  id!: string;

  @Expose()
  @Type(() => NcrRefResDto)
  ncr!: NcrRefResDto | null;

  @Expose()
  @Type(() => NcrRefResDto)
  spawnedNcrs!: NcrRefResDto[];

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
  resultNote!: string | null;

  @Expose()
  disposition!: OqcDisposition | null;

  @Expose()
  dispositionNote!: string | null;

  @Expose()
  @Type(() => Number)
  sortOkQty!: number | null;

  @Expose()
  @Type(() => Number)
  sortNgQty!: number | null;

  @Expose()
  @Type(() => QcFileResDto)
  files!: QcFileResDto[];

  @Expose()
  @Type(() => UserRefResDto)
  confirmerBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  confirmedAt!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  resolverBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  resolvedAt!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;
}
