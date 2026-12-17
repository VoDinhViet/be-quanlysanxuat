import { Exclude, Expose } from 'class-transformer';

@Exclude()
export class CountryResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;

  @Expose()
  logoUrl!: string | null;
}
