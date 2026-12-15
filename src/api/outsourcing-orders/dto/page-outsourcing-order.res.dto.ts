import { Exclude, Expose } from 'class-transformer';

import {
  OutsourcingOrderOrigin,
  OutsourcingOrderStatus,
} from '../../../database/schemas/index.js';
import {
  ClassField,
  ClassFieldOptional,
  DateField,
  DateFieldOptional,
  EnumField,
  NumberField,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class PageOutsourcingOrderResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Mã phiếu gửi gia công ngoài' })
  code!: string;

  @Expose()
  @ClassField(() => SupplierRefResDto)
  supplier!: SupplierRefResDto;

  @Expose()
  @DateField({ description: 'Ngày gửi' })
  sendDate!: Date;

  @Expose()
  @DateFieldOptional({ nullable: true, description: 'Ngày hẹn về' })
  expectedReturnDate!: Date | null;

  @Expose()
  @EnumField(() => OutsourcingOrderOrigin, {
    description: 'FROM_JOB lập từ công đoạn của Job, MANUAL lập thủ công',
  })
  origin!: OutsourcingOrderOrigin;

  @Expose()
  @EnumField(() => OutsourcingOrderStatus, {
    description: 'Trạng thái chứng từ, kiêm tiến độ nhận hàng',
  })
  status!: OutsourcingOrderStatus;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Ghi chú' })
  note!: string | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  creatorBy!: UserRefResDto | null;

  @Expose()
  @NumberField({ description: 'Tổng SL gửi mọi dòng' })
  totalQuantity!: number;

  @Expose()
  @NumberField({ description: 'Tổng SL đã nhận mọi dòng (phiếu OS-IN POSTED)' })
  receivedQuantity!: number;

  @Expose()
  @NumberField({
    description: 'Tổng SL còn lại chưa nhận (totalQuantity - receivedQuantity)',
  })
  remainingQuantity!: number;

  @Expose()
  @DateField()
  createdAt!: Date;

  @Expose()
  @DateField()
  updatedAt!: Date;
}
