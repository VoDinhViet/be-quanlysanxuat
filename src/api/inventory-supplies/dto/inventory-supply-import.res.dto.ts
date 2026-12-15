import { Exclude, Expose } from 'class-transformer';

import { InventoryAdjustmentType } from '../../../database/schemas/index.js';
import {
  ClassField,
  EnumField,
  NumberField,
  StringField,
  UUIDField,
} from '../../../decorators/field.decorators.js';

@Exclude()
export class InventorySupplyImportDocumentResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Mã phiếu điều chỉnh (PDC-YYYY-NNNNN)' })
  code!: string;

  @Expose()
  @EnumField(() => InventoryAdjustmentType)
  adjustmentType!: InventoryAdjustmentType;

  @Expose()
  @NumberField({ int: true })
  itemCount!: number;
}

@Exclude()
export class InventorySupplyImportResDto {
  @Expose()
  @ClassField(() => InventorySupplyImportDocumentResDto, { each: true })
  documents!: InventorySupplyImportDocumentResDto[];

  @Expose()
  @NumberField({
    int: true,
    description: 'Số dòng có tồn thực tế bằng tồn hiện tại',
  })
  unchangedCount!: number;
}
