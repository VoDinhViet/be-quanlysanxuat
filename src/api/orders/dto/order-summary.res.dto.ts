import { PickType } from '@nestjs/mapped-types';

import { OrderBaseResDto } from './order-base.res.dto.js';

export class OrderSummaryResDto extends PickType(OrderBaseResDto, [
  'id',
  'code',
  'partner',
  'orderDate',
  'dueDate',
  'buyerPoNo',
  'note',
] as const) {}
