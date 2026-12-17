import { z } from 'zod';

import { productionJobOperationRefResSchema } from '../../production-jobs/schemas/production-job-operation-ref.res.schema.js';
import { fileResSchema } from '../../files/schemas/file.res.schema.js';
import { userRefResSchema } from '../../users/schemas/user-ref.res.schema.js';
import { productionJobBomItemBaseResSchema } from '../../production-jobs/schemas/production-job-bom-operation.res.schema.js';

export const productionExecutionReportBomItemRefResSchema =
  productionJobBomItemBaseResSchema.pick({
    id: true,
    code: true,
    name: true,
  });

export type ProductionExecutionReportBomItemRefRes = z.infer<
  typeof productionExecutionReportBomItemRefResSchema
>;

export const productionExecutionReportResSchema = z.object({
  id: z.string(),
  productionJobOperationId: z.string(),
  operation: productionJobOperationRefResSchema,
  bomItem: productionExecutionReportBomItemRefResSchema,
  completedQuantityDelta: z.coerce.number(),
  rejectedQuantityDelta: z.coerce.number(),
  completedDate: z.coerce.date(),
  note: z.string().nullable(),
  createdAt: z.coerce.date(),
  creator: userRefResSchema.nullable(),
  files: z.array(fileResSchema),
});

export type ProductionExecutionReportRes = z.infer<
  typeof productionExecutionReportResSchema
>;
