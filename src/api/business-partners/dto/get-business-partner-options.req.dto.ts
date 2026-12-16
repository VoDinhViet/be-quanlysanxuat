import { StringFieldOptional } from '../../../decorators/field.decorators.js';

/** Không phân trang — luôn trả cả danh sách cho dropdown, giới hạn `BusinessPartnersService.OPTIONS_LIMIT`
 * (100) vì `businessPartners` là dữ liệu bulk-seed/import, không nhỏ như các catalogue khác. */
export class GetBusinessPartnerOptionsReqDto {
  @StringFieldOptional({
    description: 'Search on code or name (accent-insensitive)',
  })
  readonly q?: string;
}
