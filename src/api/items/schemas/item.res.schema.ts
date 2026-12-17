import { z } from 'zod';

import { ItemStatus, ItemType } from '../../../database/schemas/index.js';
import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { businessPartnerRefResSchema } from '../../business-partners/schemas/business-partner-ref.res.schema.js';
import { itemCategoryRefResSchema } from '../../item-categories/schemas/item-category-ref.res.schema.js';
import { supplierRefResSchema } from '../../suppliers/schemas/supplier-ref.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { itemFileResSchema } from './item-file.res.schema.js';
import { itemRefResSchema } from './item-ref.res.schema.js';

export const itemBaseResSchema = z.object({
  id: z.string(),
  code: z.string(),
  revision: z.string(),
  name: z.string(),
  type: z.enum(ItemType),
  status: z.enum(ItemStatus),
  note: z.string().nullable(),
  imageFile: optionalFileResSchema,
  partner: businessPartnerRefResSchema.nullable(),
  unit: unitRefResSchema,
  supplier: supplierRefResSchema.nullable(),
  itemCategory: itemCategoryRefResSchema.nullable(),
  minStock: z.coerce.number(),
  vatPercent: z.coerce.number(),
  supplyGrade: z.string().nullable(),
  technicalStandard: z.string().nullable(),
  dimensions: z.string().nullable(),
  specificWeight: z.coerce.number().nullable(),
  colorSurface: z.string().nullable(),
  description: z.string().nullable(),
  origin: z.string().nullable(),
  leadTime: z.string().nullable(),
  isBomConfirmed: z
    .boolean()
    .describe(
      'false: BOM chuyển từ Part chưa được rà, LSX chứa sản phẩm bị chặn duyệt (E373)',
    ),
  creatorBy: userRefResSchema.nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  clonedFrom: itemRefResSchema.nullable(),
  files: z.array(itemFileResSchema),
});

export const itemResSchema = itemBaseResSchema.transform(
  renameFileRelation('image'),
);

export type ItemRes = z.infer<typeof itemResSchema>;
