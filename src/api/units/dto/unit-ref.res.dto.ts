import { PickType } from '@nestjs/mapped-types';
import { Exclude } from 'class-transformer';

import { UnitResDto } from './unit.res.dto.js';

@Exclude()
export class UnitRefResDto extends PickType(UnitResDto, [
  'id',
  'code',
  'name',
] as const) {}
