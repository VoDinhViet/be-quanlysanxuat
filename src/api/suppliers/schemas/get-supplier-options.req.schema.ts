import { z } from 'zod';

/** Không phân trang — luôn trả cả danh sách cho dropdown, giới hạn `SuppliersService.OPTIONS_LIMIT`
 * (100) như `GET /business-partners/options`. */
export const getSupplierOptionsReqSchema = z.object({
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe('Search on code or name (accent-insensitive)'),
});

export type GetSupplierOptionsReq = z.infer<typeof getSupplierOptionsReqSchema>;
