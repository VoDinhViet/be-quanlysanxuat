import {
  ClassField,
  DateField,
  DateFieldOptional,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { OutsourcingOrderItemReqDto } from './outsourcing-order-item.req.dto.js';

export class CreateOutsourcingOrderReqDto {
  @UUIDField({ description: 'NCC gia công' })
  readonly supplierId!: string;

  @DateField({ description: 'Ngày gửi' })
  readonly sendDate!: Date;

  @DateFieldOptional({ nullable: true, description: 'Ngày hẹn về' })
  readonly expectedReturnDate?: Date | null;

  @StringFieldOptional({
    nullable: true,
    maxLength: 1000,
    description: 'Ghi chú',
  })
  readonly note?: string | null;

  @ClassField(() => OutsourcingOrderItemReqDto, { each: true })
  readonly items!: OutsourcingOrderItemReqDto[];
}
