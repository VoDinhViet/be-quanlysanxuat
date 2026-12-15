import { Exclude, Expose } from 'class-transformer';

import { OperationType } from '../../../database/schemas/index.js';
import { OperationRefResDto } from '../../operations/dto/operation-ref.res.dto.js';
import {
  ClassField,
  DateField,
  EnumField,
  NumberField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';

@Exclude()
export class RoutingOperationResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @EnumField(() => OperationType, {
    description:
      'Inhouse/Outsource của chính bước này — không phải operation.type (danh mục)',
  })
  type!: OperationType;

  @Expose()
  @NumberField({
    int: true,
    description: 'STT chạy — deterministic step ordering',
  })
  sortOrder!: number;

  @Expose()
  @StringFieldOptional({ nullable: true })
  note!: string | null;

  @Expose()
  @ClassField(() => OperationRefResDto)
  operation!: OperationRefResDto;

  @Expose()
  @DateField()
  createdAt!: Date;

  @Expose()
  @DateField()
  updatedAt!: Date;
}
