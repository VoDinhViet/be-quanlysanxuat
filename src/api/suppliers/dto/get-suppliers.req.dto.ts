import { PageOptionsDto } from '../../../common/dto/offset-pagination/page-options.dto.js';
import { SupplierStatus } from '../../../database/schemas/index.js';
import {
  EnumFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class GetSuppliersReqDto extends PageOptionsDto {
  @EnumFieldOptional(() => SupplierStatus)
  readonly status?: SupplierStatus;

  @UUIDFieldOptional({ description: 'Filter by supplier group id' })
  readonly supplierGroupId?: string;

  @UUIDFieldOptional({ description: 'Filter by country id' })
  readonly countryId?: string;
}
