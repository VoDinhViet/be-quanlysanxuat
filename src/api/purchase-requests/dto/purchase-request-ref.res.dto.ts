import { PickType } from '@nestjs/mapped-types';
import { Exclude } from 'class-transformer';

import { PurchaseRequestResDto } from './purchase-request.res.dto.js';

@Exclude()
export class PurchaseRequestRefResDto extends PickType(PurchaseRequestResDto, [
  'id',
  'code',
] as const) {}
