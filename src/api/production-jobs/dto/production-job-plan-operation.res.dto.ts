import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class ProductionJobPlanOperationResDto {
  @Expose()
  key!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;

  @Expose()
  bomItemCodes!: string[];

  @Expose()
  operationIds!: string[];

  @Expose()
  @Type(() => Number)
  sortOrder!: number;

  @Expose()
  @Type(() => Number)
  level!: number;

  @Expose()
  @Type(() => Date)
  dueDate?: Date | null;
}
