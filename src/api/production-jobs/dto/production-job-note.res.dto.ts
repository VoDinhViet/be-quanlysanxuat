import { Exclude, Expose } from 'class-transformer';

import {
  ClassFieldOptional,
  DateField,
  StringField,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class ProductionJobNoteResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Nội dung ghi chú' })
  content!: string;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, {
    nullable: true,
    description: 'Người viết',
  })
  creatorBy!: UserRefResDto | null;

  @Expose()
  @DateField({ description: 'Thời điểm viết' })
  createdAt!: Date;
}
