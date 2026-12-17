import { z } from 'zod';

export const heldRequisitionResSchema = z.object({
  requisitionId: z.string(),
  code: z.string(),
  approvedAt: z.coerce.date().nullable(),
  jobCode: z.string().nullable(),
  poOrReason: z.string().nullable(),
  departmentName: z.string().nullable(),
  creatorName: z.string().nullable(),
  quantity: z.coerce.number(),
  note: z.string().nullable(),
});

export type HeldRequisitionRes = z.infer<typeof heldRequisitionResSchema>;
