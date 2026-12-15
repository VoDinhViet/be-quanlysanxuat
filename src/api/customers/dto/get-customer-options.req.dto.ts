import { StringFieldOptional } from '../../../decorators/field.decorators.js';

/** Không phân trang — luôn trả cả danh sách cho dropdown, giới hạn `CustomersService.OPTIONS_LIMIT`
 * (100) vì `customers` là dữ liệu bulk-seed/import, không nhỏ như các catalogue khác. */
export class GetCustomerOptionsReqDto {
  @StringFieldOptional({
    description: 'Search on code or name (accent-insensitive)',
  })
  readonly q?: string;
}
