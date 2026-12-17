import { z } from 'zod';

import { NcrCostKind } from '../../../database/schemas/index.js';

const ncrCostLineReqSchema = z.object({
  kind: z.enum(NcrCostKind),
  description: z.string().trim().min(1).max(500),
  itemId: z.uuid().optional().describe('Vật tư (khi kind = MATERIAL)'),
  quantity: z.number().min(0),
  unitPrice: z.number().min(0),
});

export const saveNcrCostLinesReqSchema = z.object({
  lines: z
    .array(ncrCostLineReqSchema)
    .describe('Thay toàn bộ dòng dự toán của NCR'),
});

export type SaveNcrCostLinesReq = z.infer<typeof saveNcrCostLinesReqSchema>;
