import { Exclude, Expose, Type } from 'class-transformer';

import type { PermissionCode } from '../../../constants/permission.constant.js';

@Exclude()
export class PermissionActionResDto {
  @Expose()
  code!: PermissionCode;

  @Expose()
  action!: string;

  @Expose()
  label!: string;

  @Expose()
  description?: string;
}

@Exclude()
export class PermissionResourceResDto {
  @Expose()
  resource!: string;

  @Expose()
  block!: string;

  @Expose()
  blockLabel!: string;

  @Expose()
  label!: string;

  @Expose()
  description!: string;

  @Expose()
  codes!: PermissionCode[];

  @Expose()
  @Type(() => PermissionActionResDto)
  permissions!: PermissionActionResDto[];
}
