import { z } from 'zod';

export const roleRefResSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
});

export type RoleRefRes = z.infer<typeof roleRefResSchema>;

export const credentialResSchema = z.object({
  id: z.string(),
  username: z.string(),
  email: z.string(),
  credentialEnabled: z.boolean(),
  role: roleRefResSchema.nullable(),
});

export type CredentialRes = z.infer<typeof credentialResSchema>;
