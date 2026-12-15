import { Exclude, Expose } from 'class-transformer';

import { ClassField } from '../../../decorators/field.decorators.js';
import { CustomerRefResDto } from '../../customers/dto/customer-ref.res.dto.js';
import { OutboundOrderRefResDto } from './outbound-order-ref.res.dto.js';

@Exclude()
export class OutboundOrderCustomerRefResDto extends OutboundOrderRefResDto {
  @Expose()
  @ClassField(() => CustomerRefResDto)
  customer!: CustomerRefResDto;
}
