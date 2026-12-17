import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class RoleRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;
}

@Exclude()
export class CredentialResDto {
  @Expose()
  id!: string;

  @Expose()
  username!: string;

  @Expose()
  email!: string;

  @Expose()
  credentialEnabled!: boolean;

  @Expose()
  @Type(() => RoleRefResDto)
  role!: RoleRefResDto | null;
}
