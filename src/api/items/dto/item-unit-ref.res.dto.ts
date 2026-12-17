import { PickType } from '@nestjs/mapped-types';
import { Exclude } from 'class-transformer';

import { ItemResDto } from './item.res.dto.js';

@Exclude()
export class ItemUnitRefResDto extends PickType(ItemResDto, [
  'id',
  'code',
  'revision',
  'name',
  'unit',
  'image',
] as const) {}
