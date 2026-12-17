import { Exclude, Expose, Type } from 'class-transformer';

import { OperationType } from '../../../database/schemas/index.js';
import { OperationRefResDto } from '../../operations/dto/operation-ref.res.dto.js';

@Exclude()
export class RoutingOperationResDto {
  @Expose()
  id!: string;

  @Expose()
  type!: OperationType;

  @Expose()
  @Type(() => Number)
  sortOrder!: number;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => OperationRefResDto)
  operation!: OperationRefResDto;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
