import { Exclude, Expose } from 'class-transformer';

import { DepartmentResDto } from '../../departments/dto/department.res.dto.js';
import {
  ClassField,
  NumberField,
  StringField,
  UUIDField,
} from '../../../decorators/field.decorators.js';

@Exclude()
export class PositionResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Position code' })
  code!: string;

  @Expose()
  @StringField({ description: 'Position name, e.g. Trưởng phòng' })
  name!: string;

  @Expose()
  @ClassField(() => DepartmentResDto, {
    description: 'Department this position belongs to',
  })
  department!: DepartmentResDto;

  @Expose()
  @NumberField({ description: 'Number of staff currently in this position' })
  employeeCount!: number;
}
