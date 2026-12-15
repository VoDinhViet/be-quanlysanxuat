import { Exclude, Expose } from 'class-transformer';

import {
  ClassFieldOptional,
  DateField,
  EmailFieldOptional,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { RoleRefResDto } from './credential.res.dto.js';

@Exclude()
export class CurrentUserResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @UUIDField({
    description: 'Linked user profile id (users.id), not the credential id',
  })
  userId!: string;

  @Expose()
  @StringFieldOptional({ description: 'Username', nullable: true })
  username!: string | null;

  @Expose()
  @EmailFieldOptional({ nullable: true })
  email!: string | null;

  @Expose()
  @StringField({ description: 'Full name from the linked user profile' })
  fullName!: string;

  @Expose()
  @UUIDField({
    description:
      'Phòng ban của người dùng (users.departmentId) — dùng làm giá trị mặc định khi lập chứng từ',
  })
  departmentId!: string;

  @Expose()
  @FileField(
    'avatarFile',
    'Avatar file from the linked user (employee) profile, or null if none is linked',
  )
  avatar!: FileResDto | null;

  @Expose()
  @ClassFieldOptional(() => RoleRefResDto, {
    nullable: true,
    description: 'Role assigned to this login identity, or null if none',
  })
  role!: RoleRefResDto | null;

  @Expose()
  @DateField()
  createdAt!: Date;

  @Expose()
  @DateField()
  updatedAt!: Date;
}
