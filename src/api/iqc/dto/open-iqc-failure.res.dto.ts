import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class OpenIqcFailureResDto {
  @Expose()
  id!: string;

  @Expose()
  inspectionNo!: string;

  @Expose()
  inspectionType!: string;

  @Expose()
  itemCode!: string | null;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  status!: string;

  @Expose()
  @Type(() => Number)
  ageDays!: number;
}
