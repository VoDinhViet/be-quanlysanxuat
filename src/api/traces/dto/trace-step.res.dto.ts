import { Exclude, Expose, Type } from 'class-transformer';

import { TraceStep } from '../traces.constant.js';

@Exclude()
export class TraceStepResDto {
  @Expose()
  step!: TraceStep;

  @Expose()
  code!: string | null;

  @Expose()
  status!: string | null;

  @Expose()
  dueDate!: string | null;

  @Expose()
  @Type(() => Number)
  quantity!: number | null;

  @Expose()
  parentCode!: string | null;

  @Expose()
  note!: string | null;
}
