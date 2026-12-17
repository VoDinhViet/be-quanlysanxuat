import { z } from 'zod';

import { departmentResSchema } from './department.res.schema.js';

export const departmentWithCountsResSchema = departmentResSchema.extend({
  positionCount: z.coerce.number(),
  employeeCount: z.coerce.number(),
});

export type DepartmentWithCountsRes = z.infer<
  typeof departmentWithCountsResSchema
>;
