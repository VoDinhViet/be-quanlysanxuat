import { z } from 'zod';

export const copyItemReqSchema = z.object({
  revision: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .optional()
    .describe(
      'FG: phiên bản của bản sao (bắt buộc) — mã giữ nguyên như bản gốc',
    ),
  code: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .optional()
    .describe('SUPPLY: mã vật tư mới (bắt buộc)'),
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe('SUPPLY: tên vật tư mới — bỏ trống thì giữ tên bản gốc'),
});

export type CopyItemReq = z.infer<typeof copyItemReqSchema>;
