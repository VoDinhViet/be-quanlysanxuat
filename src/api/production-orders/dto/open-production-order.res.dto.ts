import { Exclude, Expose } from 'class-transformer';

@Exclude()
export class OpenProductionOrderResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  orderCode!: string;

  @Expose()
  status!: string;
}
