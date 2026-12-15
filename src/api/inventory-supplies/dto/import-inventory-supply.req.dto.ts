import {
  ClassField,
  DateField,
  StringFieldOptional,
} from '../../../decorators/field.decorators.js';
import { ImportInventorySupplyRowReqDto } from './import-inventory-supply-row.req.dto.js';

export class ImportInventorySupplyReqDto {
  @ClassField(() => ImportInventorySupplyRowReqDto, { each: true, minItems: 1 })
  readonly rows!: ImportInventorySupplyRowReqDto[];

  @DateField({ description: 'Ngày chứng từ của phiếu điều chỉnh' })
  readonly adjustmentDate!: Date;

  @StringFieldOptional({ maxLength: 1000, nullable: true })
  readonly note?: string | null;
}
