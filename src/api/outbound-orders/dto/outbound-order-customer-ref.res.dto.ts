import { Exclude, Expose } from 'class-transformer';

import { ClassField } from '../../../decorators/field.decorators';
import { CustomerRefResDto } from '../../customers/dto/customer-ref.res.dto';
import { OutboundOrderRefResDto } from './outbound-order-ref.res.dto';

@Exclude()
export class OutboundOrderCustomerRefResDto extends OutboundOrderRefResDto {
  @Expose()
  @ClassField(() => CustomerRefResDto)
  customer!: CustomerRefResDto;
}
