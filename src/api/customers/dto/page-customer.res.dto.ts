import { Exclude, Expose } from 'class-transformer';

import {
  ClassField,
  ClassFieldOptional,
} from '../../../decorators/field.decorators';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto';
import { CustomerBaseResDto } from './customer-base.res.dto';
import { CustomerContactResDto } from './customer-contact.res.dto';
import { CustomerGroupRefResDto } from './customer-group-ref.res.dto';

@Exclude()
export class PageCustomerResDto extends CustomerBaseResDto {
  @Expose()
  @ClassField(() => CustomerGroupRefResDto)
  group!: CustomerGroupRefResDto;

  @Expose()
  @ClassField(() => CustomerContactResDto, { each: true })
  contacts!: CustomerContactResDto[];

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  creatorBy!: UserRefResDto | null;
}
