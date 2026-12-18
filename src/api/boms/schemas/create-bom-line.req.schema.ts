import { z } from 'zod';

import { SuppliedByParty } from '../../../database/schemas/index.js';

export const createBomLineReqSchema = z.object({
  itemId: z
    .uuid()
    .describe(
      'Vật tư (SUPPLY) hoặc sản phẩm con (FG); loại dòng suy từ item. Chính sản phẩm hoặc sản ' +
        'phẩm chứa nó → E371; đã có cùng item ở cùng công đoạn → E245',
    ),
  quantity: z
    .number()
    .positive()
    .max(999_999.999999)
    .describe('Định mức trên một sản phẩm; sản phẩm con phải nguyên (E055)'),
  productOperationId: z
    .uuid()
    .describe(
      'Công đoạn của chính sản phẩm nơi vật tư được dùng hoặc sản phẩm con được lắp (E109 nếu ' +
        'không thuộc sản phẩm). Bắt buộc từ 18/12/2026; dòng cũ chưa gán chỉ còn đọc và chuyển đi',
    ),
  suppliedBy: z
    .enum(SuppliedByParty)
    .optional()
    .describe(
      'Chỉ dòng vật tư: COMPANY là vật tư mua (mặc định), PARTNER là khách cấp; dòng sản phẩm bỏ qua',
    ),
  sortOrder: z.number().int().min(0).optional(),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
});

export type CreateBomLineReq = z.infer<typeof createBomLineReqSchema>;
