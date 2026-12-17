import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class BusinessPartnerStatusStatResDto {
  @Expose()
  status!: string;

  @Expose()
  @Type(() => Number)
  partnerCount!: number;
}
