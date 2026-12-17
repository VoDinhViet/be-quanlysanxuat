import { z } from 'zod';

import { ItemStatus, ItemType } from '../../../database/schemas/index.js';

export const updateItemReqSchema = z.object({
  name: z.string().trim().min(1).max(255).optional().describe('Tên hàng hoá'),
  unitId: z.uuid().optional().describe('Unit id (ĐVT)'),
  code: z.string().trim().min(1).max(50).optional().describe('Mã hàng hoá'),
  revision: z.string().trim().min(1).max(50).optional().describe('Phiên bản'),
  type: z.enum(ItemType).optional(),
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
    .describe('Định mức tồn tối thiểu — chỉ có ý nghĩa với SUPPLY'),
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

export type UpdateItemReq = z.infer<typeof updateItemReqSchema>;
