import { z } from 'zod';

export const updateBomItemReqSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .optional()
    .describe('Mã node — chỉ node COMPONENT (E271 nếu gửi cho node SUPPLY)'),
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe('Tên node — chỉ node COMPONENT (E271 nếu gửi cho node SUPPLY)'),
  quantity: z
    .number()
    .positive()
    .max(999_999.999999)
    .optional()
    .describe(
      'SL — nguyên nếu node là COMPONENT (E055 nếu lẻ), có thể lẻ nếu là SUPPLY',
    ),
  sortOrder: z.number().int().min(0).optional(),
  unitId: z
    .uuid()
    .nullable()
    .optional()
    .describe(
      'ĐVT riêng của node — chỉ node COMPONENT (E271 nếu gửi cho node khác). Null xoá ĐVT đã gán',
    ),
  imageFileId: z
    .uuid()
    .nullable()
    .optional()
    .describe(
      'Ảnh riêng của node — chỉ node COMPONENT (E271 nếu gửi cho node khác). Null xoá ảnh đã gán; file cũ không bị xoá khỏi registry',
    ),
  note: z.string().trim().min(1).max(1000).nullable().optional(),
});

export type UpdateBomItemReq = z.infer<typeof updateBomItemReqSchema>;
