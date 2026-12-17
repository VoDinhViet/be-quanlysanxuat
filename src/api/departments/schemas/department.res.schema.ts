import { z } from 'zod';

export const departmentResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  isActive: z.boolean(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export type DepartmentRes = z.infer<typeof departmentResSchema>;
