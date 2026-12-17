import { Exclude, Expose, Type } from 'class-transformer';

import { OperationType } from '../../../database/schemas/index.js';

@Exclude()
export class ProductionJobOperationResDto {
  @Expose()
  id!: string;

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
  createdAt!: Date;
}
