import { Exclude, Expose } from 'class-transformer';

@Exclude()
export class CountryRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;

  @Expose()
  logoUrl!: string | null;
}
