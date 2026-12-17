import { PickType } from '@nestjs/mapped-types';
import { Exclude } from 'class-transformer';

import { ItemCategoryResDto } from './item-category.res.dto.js';

@Exclude()
export class ItemCategoryRefResDto extends PickType(ItemCategoryResDto, [
  'id',
  'code',
  'name',
] as const) {}
