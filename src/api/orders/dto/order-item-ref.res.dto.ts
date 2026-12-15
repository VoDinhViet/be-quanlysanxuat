import { Exclude, Expose } from 'class-transformer';

import {
  ClassField,
  ClassFieldOptional,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemFileResDto } from '../../items/dto/item-file.res.dto.js';
import { UnitRefResDto } from '../../units/dto/unit-ref.res.dto.js';

@Exclude()
export class OrderItemRefResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField()
  code!: string;

  @Expose()
  @StringFieldOptional({ nullable: true })
  revision?: string;

  @Expose()
  @StringField()
  name!: string;

  @Expose()
  @ClassField(() => UnitRefResDto)
  unit!: UnitRefResDto;

  @Expose()
  @FileField('imageFile', 'Item image')
  image!: FileResDto | null;

  @Expose()
  @ClassFieldOptional(() => ItemFileResDto, { each: true, nullable: true })
  files?: ItemFileResDto[];
}
