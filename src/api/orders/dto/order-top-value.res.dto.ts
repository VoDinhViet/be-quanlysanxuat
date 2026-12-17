import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class OrderTopValueResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  partnerName!: string;

  @Expose()
  status!: string;

  @Expose()
  dueDate!: string | null;

  @Expose()
  @Type(() => Number)
  totalValue!: number;
}
