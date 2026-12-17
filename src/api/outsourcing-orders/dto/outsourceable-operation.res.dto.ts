import { Exclude, Expose, Type } from 'class-transformer';

import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ProductionJobRefResDto } from '../../production-jobs/dto/production-job-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

@Exclude()
export class OutsourceableBomItemResDto {
  @Expose()
  code!: string;

  @Expose()
  name!: string;
}

@Exclude()
export class OutsourceableOperationSnapshotResDto {
  @Expose()
  operationId!: string | null;

  @Expose()
  code!: string;

  @Expose()
  name!: string;
}

/** Dòng popup "chọn part cần gia công". `productionJobOperationId`, `productionJobBomItemId`,
 * `itemId`, `bomItem.*`, `job.id` và `operation.*` là bộ giá trị client gửi lại khi tạo dòng OS-OUT
 * (`outsourcingOrderItemReqSchema`); `unit` chỉ để hiển thị. */
@Exclude()
export class OutsourceableOperationResDto {
  @Expose()
  productionJobOperationId!: string;

  @Expose()
  productionJobBomItemId!: string;

  @Expose()
  itemId!: string | null;

  @Expose()
  @Type(() => ProductionJobRefResDto)
  job!: ProductionJobRefResDto;

  @Expose()
  @Type(() => OutsourceableBomItemResDto)
  bomItem!: OutsourceableBomItemResDto;

  @Expose()
  @Type(() => OutsourceableOperationSnapshotResDto)
  operation!: OutsourceableOperationSnapshotResDto;

  @Expose()
  @FileField('imageFile')
  image!: FileResDto | null;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto | null;

  @Expose()
  @Type(() => Number)
  plannedQuantity!: number;

  @Expose()
  @Type(() => Number)
  sentQuantity!: number;

  @Expose()
  @Type(() => Number)
  remainingQuantity!: number;
}
