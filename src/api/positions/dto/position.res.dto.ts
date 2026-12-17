import { Exclude, Expose, Type } from 'class-transformer';

import { DepartmentResDto } from '../../departments/dto/department.res.dto.js';

@Exclude()
export class PositionResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;

  @Expose()
  @Type(() => DepartmentResDto)
  department!: DepartmentResDto;

  @Expose()
  @Type(() => Number)
  employeeCount!: number;
}
