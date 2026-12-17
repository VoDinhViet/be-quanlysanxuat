import { PickType } from '@nestjs/mapped-types';
import { Exclude } from 'class-transformer';

import { SupplierResDto } from '../../suppliers/dto/supplier.res.dto.js';

@Exclude()
export class PaymentRequestSupplierRefResDto extends PickType(SupplierResDto, [
  'id',
  'code',
  'name',
  'address',
  'phoneNumber',
  'email',
] as const) {}
