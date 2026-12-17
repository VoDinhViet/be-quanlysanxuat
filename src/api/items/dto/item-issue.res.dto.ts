import { Exclude, Expose, Type } from 'class-transformer';

import { FileResDto } from '../../files/dto/file.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

/** Một dòng vật tư (SUPPLY) as-used trong cây BOM của một FG — 1 dòng/vật tư, gộp mọi vị trí xuất
 * hiện trong cây (cùng vật tư có thể nằm dưới nhiều node cha khác nhau). Nguồn là `bom_items`,
 * không phải bảng riêng. */
@Exclude()
export class ItemIssueResDto {
  @Expose()
  itemId!: string;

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
  requiredQty!: number;
}
