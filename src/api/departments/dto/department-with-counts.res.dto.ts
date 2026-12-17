import { Expose, Type } from 'class-transformer';
import { DepartmentResDto } from './department.res.dto.js';

export class DepartmentWithCountsResDto extends DepartmentResDto {
  @Expose()
  @Type(() => Number)
  positionCount!: number;

  @Expose()
  @Type(() => Number)
  employeeCount!: number;
}
