import { z } from 'zod';

import { pageOptionsSchema } from '../../../common/schemas/page-options.schema.js';

export const getPaymentRequestLogsReqSchema = pageOptionsSchema;

export type GetPaymentRequestLogsReq = z.infer<
  typeof getPaymentRequestLogsReqSchema
>;
