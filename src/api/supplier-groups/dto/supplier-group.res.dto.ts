import { Exclude, Expose } from 'class-transformer';

@Exclude()
export class SupplierGroupResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;
}
