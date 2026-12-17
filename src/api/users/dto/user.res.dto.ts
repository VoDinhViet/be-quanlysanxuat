import { Exclude, Expose, Type } from 'class-transformer';

import { UserGender, UserStatus } from '../../../database/schemas/index.js';
import { DepartmentResDto } from '../../departments/dto/department.res.dto.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { PositionRefResDto } from '../../positions/dto/position-ref.res.dto.js';
import { CredentialResDto } from './credential.res.dto.js';

@Exclude()
export class UserResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  fullName!: string;

  @Expose()
  gender!: UserGender;

  @Expose()
  @Type(() => Date)
  dateOfBirth!: Date | null;

  @Expose()
  idNumber!: string | null;

  @Expose()
  phoneNumber!: string | null;

  @Expose()
  address!: string | null;

  @Expose()
  @FileField('avatarFile')
  avatar!: FileResDto | null;

  @Expose()
  @Type(() => DepartmentResDto)
  department!: DepartmentResDto;

  @Expose()
  @Type(() => PositionRefResDto)
  position!: PositionRefResDto;

  @Expose()
  @Type(() => Date)
  hireDate!: Date;

  @Expose()
  note!: string | null;

  @Expose()
  status!: UserStatus;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;

  @Expose()
  @Type(() => CredentialResDto)
  credential!: CredentialResDto | null;
}
