import { StringFieldOptional } from '../../../decorators/field.decorators.js';

/** Không phân trang — luôn trả cả danh sách cho dropdown, giới hạn `SuppliersService.OPTIONS_LIMIT`
 * (100) như `GET /business-partners/options`. */
export class GetSupplierOptionsReqDto {
  @StringFieldOptional({
    description: 'Search on code or name (accent-insensitive)',
  })
  readonly q?: string;
}
