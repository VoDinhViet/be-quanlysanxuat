import { z } from 'zod';

import { BomType } from '../../../database/schemas/index.js';

export const createBomItemReqSchema = z.object({
  type: z
    .enum(BomType)
    .describe(
      'COMPONENT: node cấu trúc con — gửi code + name, không gửi itemId; thêm vào node đang có vật tư thì ' +
        'toàn bộ SUPPLY cùng cha bị xoá ngầm. SUPPLY: lá vật tư — gửi itemId, không gửi code/name; ' +
        'chỉ gắn được vào node chưa có con COMPONENT (E273). Sai hình dạng → E271',
    ),
  itemId: z
    .uuid()
    .optional()
    .describe('Id vật tư (type = SUPPLY) — phải là item type SUPPLY (E270)'),
  code: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .optional()
    .describe(
      'Mã node (type = COMPONENT) — nhập tay, riêng cho vị trí này trong cây',
    ),
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe('Tên node (type = COMPONENT)'),
  unitId: z
    .uuid()
    .optional()
    .describe(
      'ĐVT riêng của node (type = COMPONENT) — chọn tự do, không giới hạn theo unit scope. Gửi cho SUPPLY → E271',
    ),
  imageFileId: z
    .uuid()
    .nullable()
    .optional()
    .describe(
      'Ảnh riêng của node (type = COMPONENT, từ POST /files?type=BOM_ITEM_IMAGE). Gửi cho SUPPLY → E271',
    ),
  parentId: z
    .uuid()
    .nullable()
    .optional()
    .describe(
      'Id node cha (bom_items); omit/null nghĩa là con trực tiếp của Cấp 0. Cha là SUPPLY → ' +
        'E052; cha đã có con COMPONENT mà thêm SUPPLY → E273',
    ),
  quantity: z
    .number()
    .positive()
    .max(999_999.999999)
    .describe(
      'SL — nguyên nếu type là COMPONENT (E055 nếu lẻ), có thể lẻ nếu type là SUPPLY',
    ),
  isOffStructure: z
    .boolean()
    .optional()
    .describe(
      'true: vật tư ngoài cấu trúc (type = SUPPLY) — gắn được cạnh node COMPONENT (bỏ E273), không bị xoá ngầm khi ' +
        'node cha có thêm con COMPONENT. Gửi cho COMPONENT → E271',
    ),
  sortOrder: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe('Sibling order; defaults to 0'),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
});

export type CreateBomItemReq = z.infer<typeof createBomItemReqSchema>;
