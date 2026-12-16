import { Exclude, Expose } from 'class-transformer';

import { PurchaseQuotationStatus } from '../../../database/schemas/index.js';
import {
  ClassFieldOptional,
  DateField,
  DateFieldOptional,
  EnumField,
  NumberFieldOptional,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { QuotationItemResDto } from './quotation-item.res.dto.js';

@Exclude()
export class QuotationResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Mã báo giá' })
  code!: string;

  @Expose()
  @EnumField(() => PurchaseQuotationStatus)
  status!: PurchaseQuotationStatus;

  @Expose()
  @StringFieldOptional({ nullable: true })
  note!: string | null;

  @Expose()
  @NumberFieldOptional({
    nullable: true,
    description: 'VND cho 1 USD; null khi phiếu không có giá USD',
  })
  exchangeRate!: number | null;

  @Expose()
  @ClassFieldOptional(() => QuotationItemResDto, { each: true })
  items?: QuotationItemResDto[];

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  senderBy!: UserRefResDto | null;

  @Expose()
  @DateFieldOptional({ nullable: true })
  sentAt!: Date | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  approverBy!: UserRefResDto | null;

  @Expose()
  @DateFieldOptional({ nullable: true })
  approvedAt!: Date | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  cancellerBy!: UserRefResDto | null;

  @Expose()
  @DateFieldOptional({ nullable: true })
  cancelledAt!: Date | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  cancellationReason!: string | null;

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
