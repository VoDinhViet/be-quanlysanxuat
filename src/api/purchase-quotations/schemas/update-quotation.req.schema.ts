import {
  ClassField,
  NumberFieldOptional,
  StringFieldOptional,
} from '../../../decorators/field.decorators.js';
import { CreateQuotationItemReqDto } from './create-quotation-item.req.dto.js';

export class UpdateQuotationReqDto {
  @StringFieldOptional({ maxLength: 1000, nullable: true })
  readonly note?: string | null;

  @NumberFieldOptional({
    min: 0.000001,
    description: 'VND cho 1 USD; bắt buộc khi có giá báo bằng USD',
  })
  readonly exchangeRate?: number;

  @ClassField(() => CreateQuotationItemReqDto, { each: true })
  readonly items!: CreateQuotationItemReqDto[];
}
