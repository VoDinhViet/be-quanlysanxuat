import { PickType } from '@nestjs/mapped-types';
import { Exclude } from 'class-transformer';

import { OrderResDto } from './order.res.dto.js';

@Exclude()
export class OrderRefResDto extends PickType(OrderResDto, [
  'id',
  'code',
] as const) {}
