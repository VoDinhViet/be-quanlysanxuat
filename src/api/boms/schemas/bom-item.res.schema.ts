import { z } from 'zod';

import { BomType } from '../../../database/schemas/index.js';
import { fileResSchema } from '../../files/schemas/file.res.schema.js';
import { unitRefResSchema } from '../../units/schemas/unit-ref.res.schema.js';
import { bomOperationResSchema } from '../../bom-operations/schemas/bom-operation.res.schema.js';

export const bomItemResSchema = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  type: z.enum(BomType),
  itemId: z.string().nullable(),
  code: z.string(),
  revision: z.string().nullable(),
  name: z.string(),
  image: fileResSchema.nullable(),
  unit: unitRefResSchema.nullable(),
  quantity: z.coerce.number(),
  sortOrder: z.coerce.number(),
  level: z.coerce.number(),
  note: z.string().nullable(),
  path: z.array(z.coerce.number()),
  operations: z.array(bomOperationResSchema),
  isOffStructure: z.boolean(),
});

export type BomItemRes = z.infer<typeof bomItemResSchema>;
