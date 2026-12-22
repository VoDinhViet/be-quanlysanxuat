import { z } from 'zod';

export const pendingApprovalsResSchema = z.object({
  purchaseRequests: z.coerce.number(),
  purchaseRequestsToSubmit: z.coerce.number(),
  purchaseQuotations: z.coerce.number(),
  purchaseQuotationsToQuote: z.coerce.number(),
  purchaseOrders: z.coerce.number(),
  orders: z.coerce.number(),
  productionOrders: z.coerce.number(),
  inventoryRequisitions: z.coerce.number(),
  outboundOrders: z.coerce.number(),
  inventoryReceiptsToPost: z.coerce.number(),
  finishedGoodsReceiptsToPost: z.coerce.number(),
  paymentRequestsToSubmit: z.coerce.number(),
  paymentRequestsPending: z.coerce.number(),
  purchaseOrdersOverdue: z.coerce.number(),
  ncrsPending: z.coerce.number(),
  ncrsToProcess: z.coerce.number(),
  outsourcingOrdersPending: z.coerce.number(),
  outsourcingOrdersToProcess: z.coerce.number(),
  supplierReturnsToPost: z.coerce.number(),
  inventoryIssuesToPost: z.coerce.number(),
  salesIssuesToPost: z.coerce.number(),
  iqcToInspect: z.coerce.number(),
  oqcToInspect: z.coerce.number(),
  productionOperationsWaiting: z.coerce.number(),
});

export type PendingApprovalsRes = z.infer<typeof pendingApprovalsResSchema>;
