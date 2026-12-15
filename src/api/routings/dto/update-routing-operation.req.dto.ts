import { OperationType } from '../../../database/schemas/index.js';
import {
  EnumFieldOptional,
  NumberFieldOptional,
  StringFieldOptional,
} from '../../../decorators/field.decorators.js';

export class UpdateRoutingOperationReqDto {
  @EnumFieldOptional(() => OperationType)
  readonly type?: OperationType;

  @NumberFieldOptional({ int: true, min: 0 })
  readonly sortOrder?: number;

  @StringFieldOptional({ nullable: true, maxLength: 1000 })
  readonly note?: string | null;
}
