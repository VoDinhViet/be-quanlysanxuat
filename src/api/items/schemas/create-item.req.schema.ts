import { ItemStatus, ItemType } from '../../../database/schemas/index.js';
import {
  EnumFieldOptional,
  NumberFieldOptional,
  StringField,
  StringFieldOptional,
  UUIDField,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class CreateItemReqDto {
  @StringField({ description: 'Tên hàng hoá', maxLength: 255 })
  name!: string;

  @UUIDField({ description: 'Unit id (ĐVT)' })
  unitId!: string;

  @StringFieldOptional({
    description:
      'Mã hàng hoá; FG tự sinh nếu bỏ trống, SUPPLY bắt buộc (người dùng tự đặt)',
    maxLength: 50,
  })
  code?: string;

  @StringFieldOptional({
    description: 'Phiên bản; mặc định R01',
    maxLength: 50,
  })
  revision?: string;

  @EnumFieldOptional(() => ItemType, {
    description: 'FG (thành phẩm) / SUPPLY (vật tư); mặc định FG',
  })
  type?: ItemType;

  @UUIDFieldOptional({ description: 'Business partner id', nullable: true })
  partnerId?: string | null;

  @UUIDFieldOptional({
    description: 'Image file id (from POST /files)',
    nullable: true,
  })
  imageFileId?: string | null;

  @EnumFieldOptional(() => ItemStatus)
  status?: ItemStatus;

  @StringFieldOptional({ description: 'Note', nullable: true, maxLength: 1000 })
  note?: string | null;

  @UUIDFieldOptional({
    nullable: true,
    description: 'NCC chính — chỉ có ý nghĩa với SUPPLY',
  })
  supplierId?: string | null;

  @UUIDFieldOptional({
    nullable: true,
    description: 'Nhóm vật tư (item_categories) — chỉ có ý nghĩa với SUPPLY',
  })
  itemCategoryId?: string | null;

  @NumberFieldOptional({
    min: 0,
    description:
      'Định mức tồn tối thiểu — chỉ có ý nghĩa với SUPPLY, dùng tính trạng thái tồn kho. Mặc định 0',
  })
  minStock?: number;

  @NumberFieldOptional({
    min: 0,
    max: 100,
    description: 'Thuế suất VAT mặc định (%), chép xuống dòng PO. Mặc định 10',
  })
  vatPercent?: number;

  @StringFieldOptional({ maxLength: 255, nullable: true })
  supplyGrade?: string | null;

  @StringFieldOptional({ maxLength: 255, nullable: true })
  technicalStandard?: string | null;

  @StringFieldOptional({ maxLength: 255, nullable: true })
  dimensions?: string | null;

  @NumberFieldOptional({
    min: 0,
    nullable: true,
    description: 'Specific weight',
  })
  specificWeight?: number | null;

  @StringFieldOptional({ maxLength: 255, nullable: true })
  colorSurface?: string | null;

  @StringFieldOptional({ maxLength: 2000, nullable: true })
  description?: string | null;

  @StringFieldOptional({ maxLength: 255, nullable: true })
  origin?: string | null;

  @StringFieldOptional({ maxLength: 100, nullable: true })
  leadTime?: string | null;

  @UUIDFieldOptional({
    each: true,
    description: 'File ids (from POST /files?type=ITEM_DOCUMENT)',
  })
  fileIds?: string[];
}
