import { UserGender, UserStatus } from '../../../database/schemas/index.js';
import {
  ClassFieldOptional,
  DateFieldOptional,
  EnumFieldOptional,
  PhoneFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';
import { UpdateCredentialReqDto } from './update-credential.req.dto.js';

export class UpdateUserReqDto {
  @StringFieldOptional({ description: 'Full name', maxLength: 255 })
  fullName?: string;

  @EnumFieldOptional(() => UserGender)
  gender?: UserGender;

  @DateFieldOptional({ nullable: true })
  dateOfBirth?: Date | null;

  @StringFieldOptional({
    description: 'CCCD/CMND number',
    nullable: true,
    maxLength: 20,
  })
  idNumber?: string | null;

  @PhoneFieldOptional({ nullable: true, maxLength: 30 })
  phoneNumber?: string | null;

  @StringFieldOptional({
    description: 'Permanent address',
    nullable: true,
    maxLength: 500,
  })
  address?: string | null;

  @UUIDFieldOptional({
    description: 'Avatar file id (from POST /files?type=USER_AVATAR)',
  })
  avatarFileId?: string | null;

  @UUIDFieldOptional({ description: 'Department id' })
  departmentId?: string;

  @UUIDFieldOptional({ description: 'Position id' })
  positionId?: string;

  @DateFieldOptional({ description: 'Hire date' })
  hireDate?: Date;

  @StringFieldOptional({ nullable: true, maxLength: 1000 })
  note?: string | null;

  @EnumFieldOptional(() => UserStatus)
  status?: UserStatus;

  @ClassFieldOptional(() => UpdateCredentialReqDto, {
    nullable: true,
    description:
      "Provision or update this user's ERP login credential. Omit entirely to leave the credential untouched",
  })
  credential?: UpdateCredentialReqDto | null;
}
