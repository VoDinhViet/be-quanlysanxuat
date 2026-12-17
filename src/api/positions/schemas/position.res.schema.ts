import { z } from 'zod';

import { departmentResSchema } from '../../departments/schemas/department.res.schema.js';

export const positionResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  department: departmentResSchema,
  employeeCount: z.coerce.number(),
});

export type PositionRes = z.infer<typeof positionResSchema>;
