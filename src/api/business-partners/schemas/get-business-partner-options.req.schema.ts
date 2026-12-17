import { z } from 'zod';

/** Không phân trang — luôn trả cả danh sách cho dropdown, giới hạn `BusinessPartnersService.OPTIONS_LIMIT`
 * (100) vì `businessPartners` là dữ liệu bulk-seed/import, không nhỏ như các catalogue khác. */
export const getBusinessPartnerOptionsReqSchema = z.object({
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Search on code or name (accent-insensitive)'),
});

export type GetBusinessPartnerOptionsReq = z.infer<
  typeof getBusinessPartnerOptionsReqSchema
>;
