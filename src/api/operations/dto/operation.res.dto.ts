import { Exclude, Expose, Type } from 'class-transformer';

import {
  OperationStatus,
  OperationType,
} from '../../../database/schemas/index.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class OperationResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;

  @Expose()
  type!: OperationType;

  @Expose()
  note!: string | null;

  @Expose()
  status!: OperationStatus;

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
