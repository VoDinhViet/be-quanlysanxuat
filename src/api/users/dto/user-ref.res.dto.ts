import { PickType } from '@nestjs/mapped-types';
import { Exclude, Expose } from 'class-transformer';

import { UserResDto } from './user.res.dto.js';

@Exclude()
export class UserRefResDto extends PickType(UserResDto, [
  'id',
  'code',
  'fullName',
] as const) {
  @Expose()
  code!: string;
}
