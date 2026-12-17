import { z } from 'zod';

import {
  optionalFileResSchema,
  renameFileRelation,
} from '../../files/schemas/file.res.schema.js';
import { productionJobDetailResSchema } from '../../production-jobs/schemas/production-job-detail.res.schema.js';

export const productionExecutionJobDetailBaseResSchema =
  productionJobDetailResSchema.extend({
    imageFile: optionalFileResSchema,
  });

export const productionExecutionJobDetailResSchema =
  productionExecutionJobDetailBaseResSchema.transform(
    renameFileRelation('image'),
  );

export type ProductionExecutionJobDetailRes = z.infer<
  typeof productionExecutionJobDetailResSchema
>;
