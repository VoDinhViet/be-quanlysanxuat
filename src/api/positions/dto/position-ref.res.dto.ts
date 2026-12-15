import { PickType } from '@nestjs/swagger';
import { Exclude } from 'class-transformer';

import { PositionResDto } from './position.res.dto.js';

@Exclude()
export class PositionRefResDto extends PickType(PositionResDto, [
  'id',
  'code',
  'name',
] as const) {}
