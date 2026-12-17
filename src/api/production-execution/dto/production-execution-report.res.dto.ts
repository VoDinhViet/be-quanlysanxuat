import { PickType } from '@nestjs/mapped-types';
import { Exclude, Expose, Type } from 'class-transformer';

import { ProductionJobBomItemResDto } from '../../production-jobs/dto/production-job-bom-operation.res.dto.js';
import { ProductionJobOperationRefResDto } from '../../production-jobs/dto/production-job-operation-ref.res.dto.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class ProductionExecutionReportBomItemRefResDto extends PickType(
  ProductionJobBomItemResDto,
  ['id', 'code', 'name'] as const,
) {}

@Exclude()
export class ProductionExecutionReportResDto {
  @Expose()
  id!: string;

  @Expose()
  productionJobOperationId!: string;

  @Expose()
  @Type(() => ProductionJobOperationRefResDto)
  operation!: ProductionJobOperationRefResDto;

  @Expose()
  @Type(() => ProductionExecutionReportBomItemRefResDto)
  bomItem!: ProductionExecutionReportBomItemRefResDto;

  @Expose()
  @Type(() => Number)
  completedQuantityDelta!: number;

  @Expose()
  @Type(() => Number)
  rejectedQuantityDelta!: number;

  @Expose()
  @Type(() => Date)
  completedDate!: Date;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => UserRefResDto)
  creator!: UserRefResDto | null;

  @Expose()
  @Type(() => FileResDto)
  files!: FileResDto[];
}
