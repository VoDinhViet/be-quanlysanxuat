import { z } from 'zod';

/** Mã và số lượng giữ dạng chuỗi thô để ô sai được báo lỗi theo dòng ở service. Ô trống phải bỏ
 * hẳn key: field tuỳ chọn vẫn từ chối chuỗi rỗng. */
export const importInventorySupplyRowReqSchema = z.object({
  rowNumber: z.number().int().positive().describe('Số dòng trong file Excel'),
  itemCode: z.string().trim().min(1).max(255).optional().describe('Mã vật tư'),
  revision: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe('Phiên bản — bỏ trống khi mã chỉ có một bản'),
  actualQuantity: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .describe('Tồn thực tế (chuỗi số, tối đa 4 số lẻ)'),
  note: z.string().trim().min(1).max(500).optional(),
});

export type ImportInventorySupplyRowReq = z.infer<
  typeof importInventorySupplyRowReqSchema
>;
