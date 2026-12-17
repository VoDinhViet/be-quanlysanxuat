import { Exclude, Expose, Type } from 'class-transformer';

import {
  SupplierStatus,
  SupplierType,
} from '../../../database/schemas/index.js';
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
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;

  @Expose()
  @Type(() => SupplierGroupRefResDto)
  group!: SupplierGroupRefResDto | null;

  @Expose()
  type!: SupplierType;

  @Expose()
  taxCode!: string | null;

  @Expose()
  phoneNumber!: string | null;

  @Expose()
  email!: string | null;

  @Expose()
  address!: string;

  @Expose()
  note!: string | null;

  @Expose()
  @FileField('logoFile')
  logo!: FileResDto | null;

  @Expose()
  @Type(() => CountryRefResDto)
  country!: CountryRefResDto | null;

  @Expose()
  @Type(() => SupplierPaymentResDto)
  payment!: SupplierPaymentResDto;

  @Expose()
  @Type(() => Number)
  rating!: number | null;

  @Expose()
  status!: SupplierStatus;

  @Expose()
  internalNote!: string | null;

  @Expose()
  @Type(() => SupplierFileResDto)
  files!: SupplierFileResDto[];

  @Expose()
  @Type(() => SupplierRepresentativeResDto)
  representatives!: SupplierRepresentativeResDto[];

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
