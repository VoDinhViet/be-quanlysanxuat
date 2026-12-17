import { Exclude, Expose } from 'class-transformer';

@Exclude()
export class LoginResDto {
  @Expose()
  userId!: string;

  @Expose()
  accessToken!: string;

  @Expose()
  refreshToken!: string;

  @Expose()
  tokenType!: string;
}
