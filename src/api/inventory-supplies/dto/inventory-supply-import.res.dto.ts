import { Exclude, Expose, Type } from 'class-transformer';

import { InventoryAdjustmentType } from '../../../database/schemas/index.js';

@Exclude()
export class InventorySupplyImportDocumentResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  adjustmentType!: InventoryAdjustmentType;

  @Expose()
  @Type(() => Number)
  itemCount!: number;
}

@Exclude()
export class InventorySupplyImportResDto {
  @Expose()
  @Type(() => InventorySupplyImportDocumentResDto)
  documents!: InventorySupplyImportDocumentResDto[];

  @Expose()
  @Type(() => Number)
  unchangedCount!: number;
}
