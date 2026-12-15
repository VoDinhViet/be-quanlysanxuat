import {
  ClassField,
  StringFieldOptional,
} from '../../../decorators/field.decorators.js';
import { CreateQuotationItemReqDto } from './create-quotation-item.req.dto.js';

export class CreateQuotationReqDto {
  @StringFieldOptional({ maxLength: 1000, nullable: true })
  readonly note?: string | null;

  @ClassField(() => CreateQuotationItemReqDto, { each: true })
  readonly items!: CreateQuotationItemReqDto[];
}
