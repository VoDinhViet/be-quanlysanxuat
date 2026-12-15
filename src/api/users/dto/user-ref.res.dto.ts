import { PickType } from '@nestjs/swagger';
import { Exclude, Expose } from 'class-transformer';

import { StringField } from '../../../decorators/field.decorators.js';
import { UserResDto } from './user.res.dto.js';

@Exclude()
export class UserRefResDto extends PickType(UserResDto, [
  'id',
  'code',
  'fullName',
] as const) {
  @Expose()
  @StringField({ description: 'Employee code' })
  code!: string;
}
