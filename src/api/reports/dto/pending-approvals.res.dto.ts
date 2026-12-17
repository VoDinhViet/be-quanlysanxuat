import { Exclude, Expose, Type } from 'class-transformer';

@Exclude()
export class PendingApprovalsResDto {
  @Expose()
  @Type(() => Number)
  purchaseRequests!: number;

  @Expose()
  @Type(() => Number)
  purchaseRequestsToSubmit!: number;

  @Expose()
  @Type(() => Number)
  purchaseQuotations!: number;

  @Expose()
  @Type(() => Number)
  purchaseQuotationsToQuote!: number;

  @Expose()
  @Type(() => Number)
  purchaseOrders!: number;

  @Expose()
  @Type(() => Number)
  orders!: number;

  @Expose()
  @Type(() => Number)
  productionOrders!: number;

  @Expose()
  @Type(() => Number)
  inventoryRequisitions!: number;

  @Expose()
  @Type(() => Number)
  outboundOrders!: number;

  @Expose()
  @Type(() => Number)
  inventoryReceiptsToPost!: number;

  @Expose()
  @Type(() => Number)
  finishedGoodsReceiptsToPost!: number;

  @Expose()
  @Type(() => Number)
  paymentRequestsToSubmit!: number;

  @Expose()
  @Type(() => Number)
  paymentRequestsPending!: number;

  @Expose()
  @Type(() => Number)
  ncrsPending!: number;

  @Expose()
  @Type(() => Number)
  ncrsToProcess!: number;

  @Expose()
  @Type(() => Number)
  outsourcingOrdersPending!: number;

  @Expose()
  @Type(() => Number)
  outsourcingOrdersToProcess!: number;

  @Expose()
  @Type(() => Number)
  supplierReturnsToPost!: number;

  @Expose()
  @Type(() => Number)
  inventoryIssuesToPost!: number;

  @Expose()
  @Type(() => Number)
  salesIssuesToPost!: number;

  @Expose()
  @Type(() => Number)
  iqcToInspect!: number;

  @Expose()
  @Type(() => Number)
  oqcToInspect!: number;
  @Expose()
  @Type(() => Number)
  productionOperationsWaiting!: number;
}
