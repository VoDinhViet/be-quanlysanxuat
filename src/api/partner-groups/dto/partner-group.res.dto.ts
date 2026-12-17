import { Exclude, Expose } from 'class-transformer';

@Exclude()
export class PartnerGroupResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;
}
