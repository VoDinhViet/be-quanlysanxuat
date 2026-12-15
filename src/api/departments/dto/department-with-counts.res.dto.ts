import { Expose } from 'class-transformer';
import { NumberField } from '../../../decorators/field.decorators.js';
import { DepartmentResDto } from './department.res.dto.js';

export class DepartmentWithCountsResDto extends DepartmentResDto {
  @Expose()
  @NumberField({ description: 'Number of positions' })
  positionCount!: number;

  @Expose()
  @NumberField({ description: 'Number of employees' })
  employeeCount!: number;
}
