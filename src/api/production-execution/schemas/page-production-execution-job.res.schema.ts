import { z } from 'zod';

import {
  ProductionJobStatus,
  ProductionOrderNcrAction,
} from '../../../database/schemas/index.js';
import {
  JobOperationEvaluation,
  JobOperationProgress,
} from '../production-execution.constant.js';
import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';

export const productionExecutionItemRefResSchema = z.object({
  code: z.string(),
  revision: z.string(),
  name: z.string(),
});

export type ProductionExecutionItemRefRes = z.infer<
  typeof productionExecutionItemRefResSchema
>;

export const pageProductionExecutionJobBaseResSchema = z.object({
  jobId: z.string(),
  jobCode: z.string(),
  operationId: z.string(),
  operationCode: z.string(),
  operationName: z.string(),
  orderCode: z.string(),
  buyerPoNo: z.string().nullable(),
  ncrAction: z.enum(ProductionOrderNcrAction).nullable(),
  item: productionExecutionItemRefResSchema,
  revision: z.string().optional(),
  imageFile: optionalFileResSchema,
  quantity: z.coerce.number(),
  orderDate: z.coerce.date(),
  dueDate: z.coerce.date().nullable(),
  jobStatus: z.enum(ProductionJobStatus),
  operationDueDate: z.coerce.date().nullable(),
  operationStatus: z.enum(JobOperationProgress),
  operationEvaluation: z.enum(JobOperationEvaluation).nullable(),
  waitingPartCount: z.coerce.number(),
});

export const pageProductionExecutionJobResSchema =
  pageProductionExecutionJobBaseResSchema.transform(
    renameFileRelation('image'),
  );

export type PageProductionExecutionJobRes = z.infer<
  typeof pageProductionExecutionJobResSchema
>;
