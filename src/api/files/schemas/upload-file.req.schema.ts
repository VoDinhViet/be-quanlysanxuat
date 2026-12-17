import { z } from 'zod';

import { UploadType } from '../../../database/schemas/index.js';

export const uploadFileReqSchema = z.object({
  type: z.enum(UploadType).describe('What this file is being uploaded for'),
});

export type UploadFileReq = z.infer<typeof uploadFileReqSchema>;
