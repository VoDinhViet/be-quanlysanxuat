import { Exclude, Expose, Type } from 'class-transformer';

import {
  ProductionJobStatus,
  ProductionOrderNcrAction,
} from '../../../database/schemas/index.js';
import { BusinessPartnerBaseResDto } from '../../business-partners/dto/business-partner-base.res.dto.js';
import { ItemRefResDto } from '../../items/dto/item-ref.res.dto.js';
import { FileField } from '../../files/dto/file.field.js';
import { FileResDto } from '../../files/dto/file.res.dto.js';

@Exclude()
export class ProductionJobResDto {
  @Expose()
  id!: string;

  @Expose()
  code!: string;

  @Expose()
  orderCode!: string;

  @Expose()
  buyerPoNo!: string | null;

  @Expose()
  @Type(() => BusinessPartnerBaseResDto)
  partner!: BusinessPartnerBaseResDto | null;

  @Expose()
  @Type(() => ItemRefResDto)
  item!: ItemRefResDto;

  @Expose()
  revision?: string;

  @Expose()
  @FileField('imageFile')
  image!: FileResDto | null;

  @Expose()
  @Type(() => Number)
  quantity!: number;

  @Expose()
  @Type(() => Date)
  orderDate!: Date;

  @Expose()
  @Type(() => Date)
  dueDate!: Date | null;

  @Expose()
  status!: ProductionJobStatus;

  @Expose()
  ncrAction!: ProductionOrderNcrAction | null;
}
