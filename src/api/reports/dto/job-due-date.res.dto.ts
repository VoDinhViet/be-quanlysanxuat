import { Exclude, Expose, Type } from 'class-transformer';

import { ProductionJobStatus } from '../../../database/schemas/index.js';

@Exclude()
export class JobDueDateResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  orderCode!: string;

  @Expose()
  @Type(() => Date)
  dueDate!: Date;

  @Expose()
  status!: ProductionJobStatus;
}
