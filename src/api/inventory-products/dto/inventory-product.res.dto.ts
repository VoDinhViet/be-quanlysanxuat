import { Exclude, Expose, Type } from 'class-transformer';

import { FileResDto } from '../../files/dto/file.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

/** Không trả `status`/`minStock` — minStock luôn 0 với FG nên FE tự suy status từ dấu `available`
 * (`docs/CODEMAPS/inventory.md`). `GET /inventory-products?status=` vẫn lọc được — filter chạy
 * thẳng trên SQL, không cần hiển thị field. */
@Exclude()
export class InventoryProductResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  revision!: string;

  @Expose()
  name!: string;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto;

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
}
