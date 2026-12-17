import { Exclude, Expose, Type } from 'class-transformer';

import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemStatus, ItemType } from '../../../database/schemas/index.js';
import { ItemCategoryRefResDto } from '../../item-categories/dto/item-category-ref.res.dto.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { ItemFileResDto } from './item-file.res.dto.js';
import { ItemRefResDto } from './item-ref.res.dto.js';

// `ItemRefResDto` kế thừa từ `ItemResDto` nên hai file import vòng nhau; ESM phát metadata
// `design:type` bằng tham chiếu trực tiếp và nổ TDZ. Bọc kiểu để metadata thành `Object`.
type Relation<T> = T;

@Exclude()
export class ItemResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  revision!: string;

  @Expose()
  name!: string;

  @Expose()
  type!: ItemType;

  @Expose()
  status!: ItemStatus;

  @Expose()
  note!: string | null;

  @Expose()
  @FileField('imageFile')
  image!: FileResDto | null;

  @Expose()
  @Type(() => ItemRefResDto)
  partner!: ItemRefResDto | null;

  @Expose()
  @Type(() => ItemRefResDto)
  unit!: Relation<ItemRefResDto>;

  @Expose()
  @Type(() => SupplierRefResDto)
  supplier!: SupplierRefResDto | null;

  @Expose()
  @Type(() => ItemCategoryRefResDto)
  itemCategory!: ItemCategoryRefResDto | null;

  @Expose()
  @Type(() => Number)
  minStock!: number;

  @Expose()
  @Type(() => Number)
  vatPercent!: number;

  @Expose()
  supplyGrade!: string | null;

  @Expose()
  technicalStandard!: string | null;

  @Expose()
  dimensions!: string | null;

  @Expose()
  @Type(() => Number)
  specificWeight!: number | null;

  @Expose()
  colorSurface!: string | null;

  @Expose()
  description!: string | null;

  @Expose()
  origin!: string | null;

  @Expose()
  leadTime!: string | null;

  @Expose()
  @Type(() => UserRefResDto)
  creatorBy!: UserRefResDto | null;

  @Expose()
  @Type(() => Date)
  createdAt!: Date;

  @Expose()
  @Type(() => Date)
  updatedAt!: Date;

  @Expose()
  @Type(() => ItemRefResDto)
  clonedFrom!: ItemRefResDto | null;

  @Expose()
  @Type(() => ItemFileResDto)
  files!: ItemFileResDto[];
}
