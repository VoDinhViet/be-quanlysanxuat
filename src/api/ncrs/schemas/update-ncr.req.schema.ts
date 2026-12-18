import { z } from 'zod';

export const updateNcrReqSchema = z.object({
  defectDescription: z.string().trim().min(1).max(1000).optional(),
  rootCause: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .optional()
    .describe('Nguyên nhân'),
  correctiveAction: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .optional()
    .describe('Biện pháp khắc phục'),
  preventiveAction: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .optional()
    .describe('Biện pháp phòng ngừa / cải tiến'),
  departmentId: z.uuid().optional().describe('Bộ phận phát sinh NCR'),
  ngQty: z
    .number()
    .min(0)
    .optional()
    .describe('SL hàng lỗi — chỉ sửa được với NCR tạo tay hoặc từ công đoạn'),
  reworkQty: z.number().min(0).optional().describe('SL sửa chữa'),
  remakeQty: z.number().min(0).optional().describe('SL làm mới'),
  specialAcceptQty: z
    .number()
    .min(0)
    .optional()
    .describe(
      'SL chấp nhận đặc biệt — chuyển từ NG sang đạt khi duyệt NCR công đoạn',
    ),
  reworkOperationIds: z
    .array(z.uuid())
    .optional()
    .describe('Công đoạn cần sửa chữa (chọn từ routing của sản phẩm)'),
});

export type UpdateNcrReq = z.infer<typeof updateNcrReqSchema>;
