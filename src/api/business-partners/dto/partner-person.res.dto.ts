import { Exclude, Expose } from 'class-transformer';

@Exclude()
export class PartnerPersonResDto {
  @Expose()
  id!: string;

  @Expose()
  name!: string;

  @Expose()
  position!: string | null;

  @Expose()
  phoneNumber!: string | null;

  @Expose()
  email!: string | null;

  @Expose()
  note!: string | null;

  @Expose()
  isPrimary!: boolean;
}
