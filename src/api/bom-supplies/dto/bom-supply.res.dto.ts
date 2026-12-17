import { Exclude, Expose, Type } from 'class-transformer';

import { FileResDto } from '../../files/dto/file.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

/**
 * Một dòng SUPPLY gắn trực tiếp vào một node cha (`GET
 * items/:itemId/bom/items/:bomItemId/supplies`) — cùng field SUPPLY mà
 * `BomItemResDto` (cây đầy đủ) đã có, trừ những field chỉ có ý nghĩa ở ngữ cảnh cây
 * (level, sortOrder, parentId, type, operations).
 */
@Exclude()
export class BomSupplyResDto {
  @Expose()
  id!: string;

  @Expose()
  itemId!: string;

  @Expose()
  code!: string;

  @Expose()
  revision!: string | null;

  @Expose()
  name!: string;

  @Expose()
  @Type(() => FileResDto)
  image!: FileResDto | null;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto | null;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  note!: string | null;
}
