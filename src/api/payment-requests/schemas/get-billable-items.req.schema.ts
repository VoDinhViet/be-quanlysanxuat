import { z } from 'zod';

export const getBillableItemsReqSchema = z.object({ supplierId: z.uuid() });

export type GetBillableItemsReq = z.infer<typeof getBillableItemsReqSchema>;
