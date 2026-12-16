import { ItemStatus, ItemType } from '../../../database/schemas/index.js';
import {
  EnumFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';
import { ToArrayFromCsv } from '../../../decorators/transform.decorators.js';

export class ExportItemsReqDto {
  @StringFieldOptional()
  readonly q?: string;

  @ToArrayFromCsv()
  @EnumFieldOptional(() => ItemType, {
    each: true,
    description:
      'Filter by item type, CSV: `FG` (Sản phẩm) or `SUPPLY` (Vật tư)',
  })
  readonly type?: ItemType[];

  @UUIDFieldOptional({ description: 'Filter by business partner id' })
  readonly partnerId?: string;

  @UUIDFieldOptional({ description: 'Filter by supplier id (SUPPLY)' })
  readonly supplierId?: string;

  @UUIDFieldOptional({ description: 'Filter by item category id (SUPPLY)' })
  readonly itemCategoryId?: string;

  @EnumFieldOptional(() => ItemStatus)
  readonly status?: ItemStatus;
}
