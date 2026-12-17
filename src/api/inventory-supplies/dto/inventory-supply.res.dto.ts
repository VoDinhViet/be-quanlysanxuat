import { Exclude, Expose, Type } from 'class-transformer';

import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemCategoryRefResDto } from '../../item-categories/dto/item-category-ref.res.dto.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

/** Không trả `status` đã suy diễn — FE tự tính từ `available`/`minStock` (ba ngưỡng
 * NORMAL/WARNING/SHORTAGE, `docs/CODEMAPS/inventory.md`). `GET /inventory-supplies?status=`
 * vẫn lọc được, filter chạy thẳng trên SQL. */
@Exclude()
export class InventorySupplyResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  name!: string;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto;

  @Expose()
  @Type(() => ItemCategoryRefResDto)
  itemCategory!: ItemCategoryRefResDto | null;

  @Expose()
  @Type(() => SupplierRefResDto)
  supplier!: SupplierRefResDto | null;

  @Expose()
  @Type(() => FileResDto)
  image!: FileResDto | null;

  @Expose()
  @Type(() => Number)
  onHand!: number;

  @Expose()
  @Type(() => Number)
  reserved!: number;

  @Expose()
  @Type(() => Number)
  bomDemand!: number;

  @Expose()
  @Type(() => Number)
  available!: number;

  @Expose()
  @Type(() => Number)
  minStock!: number;
}
