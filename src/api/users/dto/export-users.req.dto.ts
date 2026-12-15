import { UserStatus } from '../../../database/schemas/index.js';
import {
  EnumFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class ExportUsersReqDto {
  @StringFieldOptional({
    description: 'Tìm theo mã nhân viên, họ tên, email hoặc số điện thoại',
  })
  readonly q?: string;

  @EnumFieldOptional(() => UserStatus, { description: 'Filter by user status' })
  readonly status?: UserStatus;

  @UUIDFieldOptional({ description: 'Filter by department id' })
  readonly departmentId?: string;

  @UUIDFieldOptional({ description: 'Filter by position id' })
  readonly positionId?: string;
}
