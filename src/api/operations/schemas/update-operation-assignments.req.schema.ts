import { z } from 'zod';

export const updateOperationAssignmentsReqSchema = z.object({
  userIds: z
    .array(z.uuid())
    .describe(
      'Toàn bộ nhân sự được phân công vào công đoạn (thay thế danh sách hiện tại)',
    ),
});

export type UpdateOperationAssignmentsReq = z.infer<
  typeof updateOperationAssignmentsReqSchema
>;
