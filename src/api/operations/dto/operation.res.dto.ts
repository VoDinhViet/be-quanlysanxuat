import { Exclude, Expose } from 'class-transformer';

import {
  OperationStatus,
  OperationType,
} from '../../../database/schemas/index.js';
import {
  ClassField,
  DateField,
  EnumField,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class OperationResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Operation code' })
  code!: string;

  @Expose()
  @StringField({ description: 'Operation name' })
  name!: string;

  @Expose()
  @EnumField(() => OperationType)
  type!: OperationType;

  @Expose()
  @StringFieldOptional({ nullable: true })
  note!: string | null;

  @Expose()
  @EnumField(() => OperationStatus)
  status!: OperationStatus;

  @Expose()
  @ClassField(() => UserRefResDto)
  creatorBy!: UserRefResDto;

  @Expose()
  @DateField()
  createdAt!: Date;

  @Expose()
  @DateField()
  updatedAt!: Date;
}
