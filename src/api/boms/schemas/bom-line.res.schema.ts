import { z } from 'zod';

import { ItemType, SuppliedByParty } from '../../../database/schemas/index.js';
import { fileResSchema } from '../../files/schemas/file.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';

export const bomLineResSchema = z.object({
  id: z.string(),
  type: z.enum(ItemType).describe('FG: sản phẩm con, SUPPLY: vật tư'),
  itemId: z.string(),
  code: z.string(),
  revision: z.string(),
  name: z.string(),
  unit: unitRefResSchema,
  image: fileResSchema.nullable(),
  quantity: z.coerce.number(),
  productOperationId: z.string().nullable(),
  suppliedBy: z
    .enum(SuppliedByParty)
    .nullable()
    .describe('Null ở dòng sản phẩm'),
  sortOrder: z.coerce.number(),
  note: z.string().nullable(),
  hasBom: z.boolean().describe('Sản phẩm con đã có dòng BOM, để bung tiếp'),
});

export type BomLineRes = z.infer<typeof bomLineResSchema>;
