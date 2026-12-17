import { Exclude, Expose, Type } from 'class-transformer';

import { OperationType } from '../../../database/schemas/index.js';

@Exclude()
export class ProductionExecutionOperationResDto {
  @Expose()
  operationId!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;

  @Expose()
  type!: OperationType;

  @Expose()
  @Type(() => Number)
  remainingJobCount!: number;

  @Expose()
  @Type(() => Number)
  notDoneJobCount!: number;

  @Expose()
  @Type(() => Number)
  overdueJobCount!: number;
  @Expose()
  @Type(() => Number)
  waitingPartCount!: number;

  @Expose()
  isBusiest!: boolean;
}
