import { Exclude, Expose } from 'class-transformer';

import { OutsourcingReceiptStatus } from '../../../database/schemas/index.js';
import {
  BooleanField,
  ClassField,
  ClassFieldOptional,
  DateField,
  EnumField,
  NumberField,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';

@Exclude()
export class PageOutsourcingReceiptResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Mã phiếu nhận gia công ngoài' })
  code!: string;

  @Expose()
  @ClassField(() => SupplierRefResDto)
  supplier!: SupplierRefResDto;

  @Expose()
  @DateField({ description: 'Ngày nhận' })
  receiptDate!: Date;

  @Expose()
  @BooleanField({
    description: 'Có yêu cầu QC không — sinh IQC lúc tạo nếu có',
  })
  requiresIqc!: boolean;

  @Expose()
  @EnumField(() => OutsourcingReceiptStatus)
  status!: OutsourcingReceiptStatus;

  @Expose()
  @StringFieldOptional({ nullable: true, description: 'Ghi chú' })
  note!: string | null;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  creatorBy!: UserRefResDto | null;

  @Expose()
  @NumberField({ description: 'Tổng SL nhận mọi dòng của phiếu' })
  totalQuantity!: number;

  @Expose()
  @NumberField({
    description: 'Tổng SL đã trả NCC của phiếu (phiếu trả POSTED)',
  })
  returnedQuantity!: number;

  @Expose()
  @DateField()
  createdAt!: Date;

  @Expose()
  @DateField()
  updatedAt!: Date;
}
