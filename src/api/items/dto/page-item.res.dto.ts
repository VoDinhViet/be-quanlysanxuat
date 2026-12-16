import { Exclude, Expose } from 'class-transformer';

import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';
import { ItemStatus, ItemType } from '../../../database/schemas/index.js';
import {
  ClassField,
  ClassFieldOptional,
  DateField,
  EnumField,
  NumberField,
  NumberFieldOptional,
  StringField,
  StringFieldOptional,
  UUIDField,
} from '../../../decorators/field.decorators.js';
import { ItemCategoryRefResDto } from '../../item-categories/dto/item-category-ref.res.dto.js';
import { SupplierRefResDto } from '../../suppliers/dto/supplier-ref.res.dto.js';
import { UserRefResDto } from '../../users/dto/user-ref.res.dto.js';
import { ItemRefResDto } from './item-ref.res.dto.js';

@Exclude()
export class PageItemResDto {
  @Expose()
  @UUIDField()
  id!: string;

  @Expose()
  @StringField({ description: 'Mã hàng hoá' })
  code!: string;

  @Expose()
  @StringField({ description: 'Phiên bản; mặc định R01' })
  revision!: string;

  @Expose()
  @StringField({ description: 'Tên hàng hoá' })
  name!: string;

  @Expose()
  @EnumField(() => ItemType, {
    description: 'FG (thành phẩm) / SUPPLY (vật tư)',
  })
  type!: ItemType;

  @Expose()
  @EnumField(() => ItemStatus)
  status!: ItemStatus;

  @Expose()
  @StringFieldOptional({ nullable: true })
  note!: string | null;

  @Expose()
  @FileField('imageFile', 'Image file')
  image!: FileResDto | null;

  @Expose()
  @ClassFieldOptional(() => ItemRefResDto, { nullable: true })
  partner!: ItemRefResDto | null;

  @Expose()
  @ClassField(() => ItemRefResDto)
  unit!: ItemRefResDto;

  @Expose()
  @ClassFieldOptional(() => SupplierRefResDto, {
    nullable: true,
    description: 'NCC chính — chỉ có ý nghĩa với SUPPLY',
  })
  supplier!: SupplierRefResDto | null;

  @Expose()
  @ClassFieldOptional(() => ItemCategoryRefResDto, {
    nullable: true,
    description: 'Nhóm vật tư — chỉ có ý nghĩa với SUPPLY',
  })
  itemCategory!: ItemCategoryRefResDto | null;

  @Expose()
  @NumberField({
    description: 'Định mức tồn tối thiểu — chỉ có ý nghĩa với SUPPLY',
  })
  minStock!: number;

  @Expose()
  @NumberField({ description: 'Thuế suất VAT mặc định (%)' })
  vatPercent!: number;

  @Expose()
  @StringFieldOptional({ nullable: true })
  supplyGrade!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  technicalStandard!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  dimensions!: string | null;

  @Expose()
  @NumberFieldOptional({ nullable: true, description: 'Specific weight' })
  specificWeight!: number | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  colorSurface!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  description!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  origin!: string | null;

  @Expose()
  @StringFieldOptional({ nullable: true })
  leadTime!: string | null;

  @Expose()
  @NumberFieldOptional({
    description:
      'Tồn thực tế hiện tại (gộp mọi kho) — chỉ có khi gọi với withOnHand=true',
  })
  onHand?: number;

  @Expose()
  @ClassFieldOptional(() => UserRefResDto, { nullable: true })
  creatorBy!: UserRefResDto | null;

  @Expose()
  @DateField()
  createdAt!: Date;

  @Expose()
  @DateField()
  updatedAt!: Date;
}
