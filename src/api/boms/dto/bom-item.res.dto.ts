import { Exclude, Expose, Type } from 'class-transformer';

import { FileResDto } from '../../files/dto/file.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';
import { BomOperationResDto } from '../../bom-operations/dto/bom-operation.res.dto.js';
import { BomType } from '../../../database/schemas/index.js';

@Exclude()
export class BomItemResDto {
  @Expose()
  id!: string;

  @Expose()
  parentId!: string | null;

  @Expose()
  type!: BomType;

  @Expose()
  itemId!: string | null;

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
  @Type(() => Number)
  sortOrder!: number;

  @Expose()
  @Type(() => Number)
  level!: number;

  @Expose()
  note!: string | null;

  @Expose()
  @Type(() => Number)
  path!: number[];

  @Expose()
  @Type(() => BomOperationResDto)
  operations!: BomOperationResDto[];
  @Expose()
  isOffStructure!: boolean;
}
