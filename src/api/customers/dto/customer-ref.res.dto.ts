import { PickType } from '@nestjs/swagger';
import { Exclude } from 'class-transformer';

import { CustomerResDto } from './customer.res.dto.js';

@Exclude()
export class CustomerRefResDto extends PickType(CustomerResDto, [
  'id',
  'code',
  'name',
] as const) {}
