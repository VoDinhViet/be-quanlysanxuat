import { z } from 'zod';

import { ItemStatus, ItemType } from '../../../database/schemas/index.js';

export const createItemReqSchema = z.object({
  name: z.string().trim().min(1).max(255).describe('Tên hàng hoá'),
  unitId: z.uuid().describe('Unit id (ĐVT)'),
  code: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .optional()
    .describe(
      'Mã hàng hoá; FG tự sinh nếu bỏ trống, SUPPLY bắt buộc (người dùng tự đặt)',
    ),
  revision: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .optional()
    .describe('Phiên bản; mặc định R01'),
  type: z
    .enum(ItemType)
    .optional()
    .describe('FG (thành phẩm) / SUPPLY (vật tư); mặc định FG'),
  partnerId: z.uuid().nullable().optional().describe('Business partner id'),
  imageFileId: z
    .uuid()
    .nullable()
    .optional()
    .describe('Image file id (from POST /files)'),
  status: z.enum(ItemStatus).optional(),
  note: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .nullable()
    .optional()
    .describe('Note'),
  supplierId: z
    .uuid()
    .nullable()
    .optional()
    .describe('NCC chính — chỉ có ý nghĩa với SUPPLY'),
  itemCategoryId: z
    .uuid()
    .nullable()
    .optional()
    .describe('Nhóm vật tư (item_categories) — chỉ có ý nghĩa với SUPPLY'),
  minStock: z
    .number()
    .min(0)
    .optional()
    .describe(
      'Định mức tồn tối thiểu — chỉ có ý nghĩa với SUPPLY, dùng tính trạng thái tồn kho. Mặc định 0',
    ),
  vatPercent: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe('Thuế suất VAT mặc định (%), chép xuống dòng PO. Mặc định 10'),
  supplyGrade: z.string().trim().min(1).max(255).nullable().optional(),
  technicalStandard: z.string().trim().min(1).max(255).nullable().optional(),
  dimensions: z.string().trim().min(1).max(255).nullable().optional(),
  specificWeight: z
    .number()
    .min(0)
    .nullable()
    .optional()
    .describe('Specific weight'),
  colorSurface: z.string().trim().min(1).max(255).nullable().optional(),
  description: z.string().trim().min(1).max(2000).nullable().optional(),
  origin: z.string().trim().min(1).max(255).nullable().optional(),
  leadTime: z.string().trim().min(1).max(100).nullable().optional(),
  fileIds: z
    .array(z.uuid())
    .optional()
    .describe('File ids (from POST /files?type=ITEM_DOCUMENT)'),
});

export type CreateItemReq = z.infer<typeof createItemReqSchema>;
