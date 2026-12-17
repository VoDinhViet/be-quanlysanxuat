import { z } from 'zod';

export const exportProductionJobsPlanReqSchema = z.object({
  jobIds: z
    .union([z.string(), z.array(z.string())], {
      error: 'Vui lòng chọn ít nhất một Job để xuất.',
    })
    .transform((value) =>
      (typeof value === 'string' ? value.split(',') : value)
        .map((id) => id.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.uuid()).min(1, 'Vui lòng chọn ít nhất một Job để xuất.'))
    .describe(
      'Danh sách ID Job sản xuất cần xuất, cách nhau dấu phẩy (bắt buộc)',
    ),
});

export type ExportProductionJobsPlanReq = z.infer<
  typeof exportProductionJobsPlanReqSchema
>;
