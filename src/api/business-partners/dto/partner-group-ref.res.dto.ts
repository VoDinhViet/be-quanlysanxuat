import { Exclude, Expose } from 'class-transformer';

@Exclude()
export class PartnerGroupRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;
}
