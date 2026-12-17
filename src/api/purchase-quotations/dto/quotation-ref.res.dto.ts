import { PickType } from '@nestjs/mapped-types';
import { Exclude } from 'class-transformer';

import { QuotationResDto } from './quotation.res.dto.js';

@Exclude()
export class QuotationRefResDto extends PickType(QuotationResDto, [
  'id',
  'code',
] as const) {}
