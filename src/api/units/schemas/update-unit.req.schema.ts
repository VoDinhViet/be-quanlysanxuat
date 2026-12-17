import { UnitStatus, UnitType } from '../../../database/schemas/index.js';
import {
  EnumFieldOptional,
  StringFieldOptional,
} from '../../../decorators/field.decorators.js';

export class UpdateUnitReqDto {
  @StringFieldOptional({ maxLength: 50, description: 'Unit code' })
  code?: string;

  @StringFieldOptional({ maxLength: 100, description: 'Unit name, e.g. Cái' })
  name?: string;

  @EnumFieldOptional(() => UnitType)
  type?: UnitType;

  @EnumFieldOptional(() => UnitStatus)
  status?: UnitStatus;
}
