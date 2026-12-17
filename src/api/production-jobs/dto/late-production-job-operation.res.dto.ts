import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class LateProductionJobOperationResDto {
  @Expose()
  orderCode!: string;

  @Expose()
  jobCode!: string;

  @Expose()
  operationName!: string;

  @Expose()
  dueDate!: string;

  @Expose()
  @Type(() => Number)
  daysOverdue!: number;

  @Expose()
  @Type(() => Number)
  completedQuantity!: number;

  @Expose()
  @Type(() => Number)
  jobQuantity!: number;
}
