import { Exclude, Expose, Type } from 'class-transformer';

import type { PermissionCode } from '../../../constants/permission.constant.js';

@Exclude()
export class RoleResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;

  @Expose()
  description!: string | null;

  @Expose()
  permissions!: PermissionCode[];

  @Expose()
  isSystem!: boolean;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
