import { Exclude, Expose } from 'class-transformer';

import type { PermissionCode } from '../../../constants/permission.constant.js';

@Exclude()
export class CurrentPermissionsResDto {
  @Expose()
  permissions!: PermissionCode[];
}
