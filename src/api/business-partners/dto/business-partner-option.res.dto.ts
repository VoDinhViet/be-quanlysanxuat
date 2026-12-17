import { Exclude, Expose } from 'class-transformer';

@Exclude()
export class BusinessPartnerOptionResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;
}
