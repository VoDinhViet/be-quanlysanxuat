import { z } from 'zod';

export const assignRoleReqSchema = z.object({
  roleId: z
    .uuid()
    .describe(
      'Role id to assign to the user (applied to their login credential)',
    ),
});

export type AssignRoleReq = z.infer<typeof assignRoleReqSchema>;
