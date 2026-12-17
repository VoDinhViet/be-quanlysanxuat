import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class OrderProgressResDto {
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
  jobCount!: number;

  @Expose()
  @Type(() => Number)
  completedJobCount!: number;
}
