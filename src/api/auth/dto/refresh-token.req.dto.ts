import { StringField } from '../../../decorators/field.decorators.js';

export class RefreshTokenReqDto {
  @StringField({ description: 'Refresh token' })
  refreshToken!: string;
}
