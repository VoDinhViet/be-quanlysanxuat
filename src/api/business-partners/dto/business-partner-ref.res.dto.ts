import { PickType } from '@nestjs/mapped-types';
import { Exclude } from 'class-transformer';

import { BusinessPartnerResDto } from './business-partner.res.dto.js';

@Exclude()
export class BusinessPartnerRefResDto extends PickType(BusinessPartnerResDto, [
  'id',
  'code',
  'name',
] as const) {}
