import { Exclude, Expose, Type } from 'class-transformer';

import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { RoleRefResDto } from './credential.res.dto.js';

@Exclude()
export class CurrentUserResDto {
  @Expose()
  id!: string;

  @Expose()
  userId!: string;

  @Expose()
  username!: string | null;

  @Expose()
  email!: string | null;

  @Expose()
  fullName!: string;

  @Expose()
  departmentId!: string;

  @Expose()
  // Avatar của hồ sơ nhân viên liên kết, `null` nếu chưa liên kết
  @FileField('avatarFile')
  avatar!: FileResDto | null;

  @Expose()
  @Type(() => RoleRefResDto)
  role!: RoleRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
