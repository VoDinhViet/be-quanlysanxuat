import { Exclude, Expose, Type } from 'class-transformer';

import { PartnerStatus } from '../../../database/schemas/index.js';

@Exclude()
export class BusinessPartnerBaseResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;

  @Expose()
  taxCode!: string | null;

  @Expose()
  phoneNumber!: string | null;

  @Expose()
  email!: string | null;

  @Expose()
  address!: string | null;

  @Expose()
  note!: string | null;

  @Expose()
  status!: PartnerStatus;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;
}
