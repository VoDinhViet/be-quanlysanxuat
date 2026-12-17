import { z } from 'zod';

const standaloneOutsourcingOrderItemReqSchema = z.object({
  itemCode: z
    .string()
    .trim()
    .min(1)
    .max(50)
    .describe('Mã sản phẩm/chi tiết gửi đi'),
  itemName: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .describe('Tên sản phẩm/chi tiết gửi đi'),
  unitId: z.uuid().describe('Đơn vị tính'),
  quantity: z
    .number()
    .min(0.0001)
    .max(1_000_000_000_000)
    .describe('SL gửi (tối đa 4 số thập phân)'),
  weight: z
    .number()
    .min(0)
    .max(999_999_999.999)
    .optional()
    .describe('Trọng lượng (kg)'),
  area: z
    .number()
    .min(0)
    .max(999_999_999.999)
    .optional()
    .describe('Diện tích (m²)'),
  note: z.string().trim().min(1).max(500).optional().describe('Ghi chú dòng'),
});

export type StandaloneOutsourcingOrderItemReq = z.infer<
  typeof standaloneOutsourcingOrderItemReqSchema
>;

export const createStandaloneOutsourcingOrderReqSchema = z.object({
  supplierId: z.uuid().describe('NCC gia công'),
  operationId: z
    .uuid()
    .describe(
      'Công đoạn gia công ngoài (operations, đang hoạt động — công đoạn ngừng dùng bị E322) áp cho cả phiếu',
    ),
  sendDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .describe('Ngày gửi'),
  expectedReturnDate: z
    .string()
    .pipe(z.coerce.date({ error: 'Ngày không hợp lệ' }))
    .nullable()
    .optional()
    .describe('Ngày hẹn về'),
  note: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .nullable()
    .optional()
    .describe('Ghi chú'),
  items: z.array(standaloneOutsourcingOrderItemReqSchema),
});

export type CreateStandaloneOutsourcingOrderReq = z.infer<
  typeof createStandaloneOutsourcingOrderReqSchema
>;
