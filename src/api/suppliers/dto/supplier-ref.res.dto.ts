import { Exclude, Expose } from 'class-transformer';

@Exclude()
export class SupplierRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;
}
