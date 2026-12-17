import { Exclude, Expose } from 'class-transformer';

@Exclude()
export class SupplierGroupRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;
}
