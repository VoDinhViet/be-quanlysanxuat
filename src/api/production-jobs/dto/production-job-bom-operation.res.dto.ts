import { Exclude, Expose, Type } from 'class-transformer';

import {
  OperationType,
  ProductionJobBomItemType,
} from '../../../database/schemas/index.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';

@Exclude()
export class ProductionJobBomOperationResDto {
  @Expose()
  id!: string | null;

  @Expose()
  operationId!: string | null;

  @Expose()
  code!: string;

  @Expose()
  name!: string;

  @Expose()
  type!: OperationType;

  @Expose()
  @Type(() => Number)
  sortOrder!: number;

  @Expose()
  note!: string | null;

  @Expose()
  nextOperationName!: string | null;

  @Expose()
  isReady!: boolean;

  @Expose()
  @Type(() => Number)
  plannedQuantity!: number;

  @Expose()
  @Type(() => Number)
  completedQuantity!: number;

  @Expose()
  @Type(() => Number)
  rejectedQuantity!: number;

  @Expose()
  @Type(() => Date)
  completedDate!: Date | null;

  @Expose()
  @Type(() => Date)
  manualClosedAt!: Date | null;

  @Expose()
  @Type(() => UserRefResDto)
  manualClosedBy!: UserRefResDto | null;

  @Expose()
  manualCloseReason!: string | null;

  @Expose()
  @Type(() => Number)
  allowedRejectedQuantity!: number | null;

  @Expose()
  isRejectedOverAllowance!: boolean;

  @Expose()
  @Type(() => Date)
  lastReportedAt!: Date | null;

  @Expose()
  @Type(() => Date)
  dueDate!: Date | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date | null;
}

@Exclude()
export class ProductionJobBomItemResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  revision?: string | null;

  @Expose()
  name!: string;

  @Expose()
  itemType!: ProductionJobBomItemType;

  @Expose()
  @FileField('imageFile')
  image!: FileResDto | null;

  @Expose()
  @Type(() => ProductionJobBomOperationResDto)
  operations!: ProductionJobBomOperationResDto[];
}
