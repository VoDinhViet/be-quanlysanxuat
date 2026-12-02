import {
  ClassField,
  DateField,
  StringFieldOptional,
} from '../../../decorators/field.decorators';
import { ImportInventorySupplyRowReqDto } from './import-inventory-supply-row.req.dto';

export class ImportInventorySupplyReqDto {
  @ClassField(() => ImportInventorySupplyRowReqDto, { each: true, minItems: 1 })
  readonly rows!: ImportInventorySupplyRowReqDto[];

  @DateField({ description: 'Ngày chứng từ của phiếu điều chỉnh' })
  readonly adjustmentDate!: Date;

  @StringFieldOptional({ maxLength: 1000, nullable: true })
  readonly note?: string | null;
}
