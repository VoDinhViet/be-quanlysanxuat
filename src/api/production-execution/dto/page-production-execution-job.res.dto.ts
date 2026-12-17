import { Exclude, Expose, Type } from 'class-transformer';

import {
  ProductionJobStatus,
  ProductionOrderNcrAction,
} from '../../../database/schemas/index.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import {
  JobOperationEvaluation,
  JobOperationProgress,
} from '../production-execution.constant.js';

@Exclude()
export class ProductionExecutionItemRefResDto {
  @Expose()
  code!: string;

  @Expose()
  revision!: string;

  @Expose()
  name!: string;
}

@Exclude()
export class PageProductionExecutionJobResDto {
  @Expose()
  jobId!: string;

  @Expose()
  jobCode!: string;

  @Expose()
  operationId!: string;

  @Expose()
  operationCode!: string;

  @Expose()
  operationName!: string;

  @Expose()
  orderCode!: string;

  @Expose()
  buyerPoNo!: string | null;

  @Expose()
  ncrAction!: ProductionOrderNcrAction | null;

  @Expose()
  @Type(() => ProductionExecutionItemRefResDto)
  item!: ProductionExecutionItemRefResDto;

  @Expose()
  revision?: string;

  @Expose()
  @FileField('imageFile')
  image!: FileResDto | null;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => Date)
  orderDate!: Date;

  @Expose()
  @Type(() => Date)
  dueDate!: Date | null;

  @Expose()
  jobStatus!: ProductionJobStatus;

  @Expose()
  @Type(() => Date)
  operationDueDate!: Date | null;

  @Expose()
  operationStatus!: JobOperationProgress;

  @Expose()
  operationEvaluation!: JobOperationEvaluation | null;

  @Expose()
  @Type(() => Number)
  waitingPartCount!: number;
}
