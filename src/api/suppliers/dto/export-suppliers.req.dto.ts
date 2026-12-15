import { SupplierStatus } from '../../../database/schemas/index.js';
import {
  EnumFieldOptional,
  StringFieldOptional,
  UUIDFieldOptional,
} from '../../../decorators/field.decorators.js';

export class ExportSuppliersReqDto {
  @StringFieldOptional()
  readonly q?: string;

  @EnumFieldOptional(() => SupplierStatus)
  readonly status?: SupplierStatus;

  @UUIDFieldOptional({ description: 'Filter by supplier group id' })
  readonly supplierGroupId?: string;

  @UUIDFieldOptional({ description: 'Filter by country id' })
  readonly countryId?: string;
}
