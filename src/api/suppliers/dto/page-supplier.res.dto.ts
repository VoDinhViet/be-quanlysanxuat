import { Exclude, Expose } from 'class-transformer';

import {
  SupplierStatus,
  SupplierType,
} from '../../../database/schemas/index.js';
import {
  ClassField,
  ClassFieldOptional,
  DateField,
  EnumField,
  NumberFieldOptional,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { CountryRefResDto } from './country-ref.res.dto.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { SupplierFileResDto } from './supplier-file.res.dto.js';
import { SupplierGroupRefResDto } from './supplier-group-ref.res.dto.js';
import { SupplierPaymentResDto } from './supplier-payment.res.dto.js';
import { SupplierRepresentativeResDto } from './supplier-representative.res.dto.js';

@Exclude()
export class PageSupplierResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Supplier code' })
  code!: string;

  @Expose()
  @StringField({ description: 'Supplier name' })
  name!: string;

  @Expose()
  @ClassFieldOptional(() => SupplierGroupRefResDto, { nullable: true })
  group!: SupplierGroupRefResDto | null;

  @Expose()
  @EnumField(() => SupplierType)
  type!: SupplierType;

  @Expose()
  @StringFieldOptional({ description: 'Tax code', nullable: true })
  taxCode!: string | null;

  @Expose()
  @StringFieldOptional({ description: 'Phone number', nullable: true })
  phoneNumber!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  email!: string | null;

  @Expose()
  @StringField({ description: 'Address' })
  address!: string;

  @Expose()
  @StringFieldOptional({ nullable: true })
  note!: string | null;

  @Expose()
  @FileField('logoFile', 'Logo file')
  logo!: FileResDto | null;

  @Expose()
  @ClassFieldOptional(() => CountryRefResDto, { nullable: true })
  country!: CountryRefResDto | null;

  @Expose()
  @ClassField(() => SupplierPaymentResDto)
  payment!: SupplierPaymentResDto;

  @Expose()
  @NumberFieldOptional({ nullable: true })
  rating!: number | null;

  @Expose()
  @EnumField(() => SupplierStatus)
  status!: SupplierStatus;

  @Expose()
  @StringFieldOptional({ nullable: true })
  internalNote!: string | null;

  @Expose()
  @ClassField(() => SupplierFileResDto, { each: true })
  files!: SupplierFileResDto[];

  @Expose()
  @ClassField(() => SupplierRepresentativeResDto, { each: true })
  representatives!: SupplierRepresentativeResDto[];

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  creatorBy!: UserRefResDto | null;

  @Expose()
  @DateField()
  createdAt!: Date;

  @Expose()
  @DateField()
  updatedAt!: Date;
}
