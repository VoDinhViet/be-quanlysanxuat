import { Exclude, Expose, Type } from 'class-transformer';

import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemFileResDto } from '../../items/dto/item-file.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

@Exclude()
export class OrderItemRefResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  revision?: string;

  @Expose()
  name!: string;

  @Expose()
  @Type(() => UnitRefResDto)
  unit!: UnitRefResDto;

  @Expose()
  @FileField('imageFile')
  image!: FileResDto | null;

  @Expose()
  @Type(() => ItemFileResDto)
  files?: ItemFileResDto[];
}
