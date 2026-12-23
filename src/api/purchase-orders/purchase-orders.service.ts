import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  count,
  desc,
  eq,
  exists,
  gte,
  inArray,
  lt,
  ne,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { moneyDecimals, roundDecimal } from '../../common/utils/decimal.js';
import { hasFields } from '../../common/utils/object.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import { vnToday } from '../../common/utils/time.js';
import {
  InventoryDocumentStatus,
  inventoryReceiptItems,
  inventoryReceipts,
  Currency,
  items,
  purchaseOrderItems,
  purchaseOrders,
  PurchaseQuotationStatus,
  purchaseQuotationItemSuppliers,
  purchaseQuotationItems,
  purchaseQuotations,
  purchaseRequestItems,
  purchaseRequests,
  PurchaseOrderStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { getOnHandQuantityByItemId } from '../inventory/item-stock.query.js';
import { receiptIdsOfPurchaseOrder } from '../inventory-receipts/inventory-receipts.query.js';
import { CONFIRMED_RECEIPT_STATUSES } from '../inventory-receipts/inventory-receipts.write.js';
import { PaymentRequestItemsService } from '../payment-requests/payment-request-items.service.js';
import { PaymentRequestsService } from '../payment-requests/payment-requests.service.js';
import type { CancelPurchaseOrderReq } from './schemas/cancel-purchase-order.req.schema.js';
import type { ClosePurchaseOrderReq } from './schemas/close-purchase-order.req.schema.js';
import type { GetPurchaseOrdersReq } from './schemas/get-purchase-orders.req.schema.js';
import type { UpdatePurchaseOrderAdvancePaymentReq } from './schemas/update-purchase-order-advance-payment.req.schema.js';
import type { UpdatePurchaseOrderItemReq } from './schemas/update-purchase-order-item.req.schema.js';
import type { UpdatePurchaseOrderReq } from './schemas/update-purchase-order.req.schema.js';
import { PurchaseOrderProgress } from './purchase-orders.constant.js';
import { lockPurchaseOrders } from './purchase-order-lock.js';
import {
  getReceivedQuantityByPurchaseOrderItemId,
  orderReceivedQuantitySubquery,
} from './purchase-order-received-quantity.query.js';
import {
  calculateSettledAmounts,
  setClosedLineToReceived,
} from './purchase-order-settlement.js';
import {
  calculatePurchaseOrderAmounts,
  convertAmount,
  getBilledQuotationQuantityByPurchaseOrderItemId,
  orderAggregateSubquery,
  purchaseOrderGrandTotalSql,
} from './purchase-orders.query.js';
import { isOverduePurchaseOrder } from './purchase-orders.predicate.js';
import type {
  CreatePendingOrdersFromQuotationInput,
  PurchaseOrderPendingLine,
} from './types/pending-order.type.js';
import { z } from 'zod';
import {
  pagePurchaseOrderResSchema,
  type PagePurchaseOrderRes,
} from './schemas/page-purchase-order.res.schema.js';
import {
  purchaseOrderResSchema,
  type PurchaseOrderRes,
} from './schemas/purchase-order.res.schema.js';

type OrderProgressRefs = {
  orderedQuantity: SQL<number>;
  receivedQuantity: SQL<number>;
};

type PurchaseOrderDetailRow = Awaited<
  ReturnType<PurchaseOrdersService['findPurchaseOrderDetail']>
>;

type ActionAvailability = {
  isAllowed: boolean;
  blockingDocuments: { id: string; code: string }[];
};

type CancellableOrder = {
  id: string;
  code: string;
  quotationId: string | null;
  quotation: { status: PurchaseQuotationStatus } | null;
};

const CONFIRMED_UNPOSTED_STATUSES = CONFIRMED_RECEIPT_STATUSES.filter(
  (status) => status !== InventoryDocumentStatus.POSTED,
);
const UNPOSTED_STATUSES = [
  InventoryDocumentStatus.DRAFT,
  ...CONFIRMED_UNPOSTED_STATUSES,
];

@Injectable()
export class PurchaseOrdersService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly paymentRequestsService: PaymentRequestsService,
    private readonly paymentRequestItemsService: PaymentRequestItemsService,
  ) {}

  async getPurchaseOrders(
    query: GetPurchaseOrdersReq,
  ): Promise<OffsetPaginatedDto<PagePurchaseOrderRes>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const supplyKeyword = query.supplyKeyword
      ? containsPattern(query.supplyKeyword)
      : undefined;

    const orderedAgg = orderAggregateSubquery(this.db);
    const receivedAgg = orderReceivedQuantitySubquery(this.db);
    const refs = this.buildProgressRefs(orderedAgg, receivedAgg);

    const hasItemFilters = Boolean(query.purchaseRequestId || supplyKeyword);

    const where = and(
      keyword
        ? or(
            unaccentILike(purchaseOrders.code, keyword),
            exists(
              this.db
                .select({ one: sql`1` })
                .from(purchaseOrderItems)
                .innerJoin(
                  purchaseRequestItems,
                  eq(
                    purchaseRequestItems.id,
                    purchaseOrderItems.purchaseRequestItemId,
                  ),
                )
                .innerJoin(items, eq(items.id, purchaseRequestItems.itemId))
                .innerJoin(
                  purchaseRequests,
                  eq(
                    purchaseRequests.id,
                    purchaseRequestItems.purchaseRequestId,
                  ),
                )
                .where(
                  and(
                    eq(purchaseOrderItems.purchaseOrderId, purchaseOrders.id),
                    or(
                      unaccentILike(items.name, keyword),
                      unaccentILike(items.code, keyword),
                      unaccentILike(purchaseRequests.code, keyword),
                    ),
                  ),
                ),
            ),
          )
        : undefined,
      query.supplierId
        ? eq(purchaseOrders.supplierId, query.supplierId)
        : undefined,
      query.quotationId
        ? eq(purchaseOrders.quotationId, query.quotationId)
        : undefined,
      query.status ? eq(purchaseOrders.status, query.status) : undefined,
      query.progress
        ? this.buildProgressCondition(refs, query.progress)
        : undefined,
      query.isOverdue
        ? isOverduePurchaseOrder(refs.orderedQuantity, refs.receivedQuantity)
        : undefined,
      query.hasRemainingReceipt
        ? or(
            this.buildProgressCondition(refs, PurchaseOrderProgress.ORDERED),
            this.buildProgressCondition(refs, PurchaseOrderProgress.RECEIVING),
          )
        : undefined,
      hasItemFilters
        ? exists(
            this.db
              .select({ one: sql`1` })
              .from(purchaseOrderItems)
              .innerJoin(
                purchaseRequestItems,
                eq(
                  purchaseRequestItems.id,
                  purchaseOrderItems.purchaseRequestItemId,
                ),
              )
              .innerJoin(items, eq(items.id, purchaseRequestItems.itemId))
              .where(
                and(
                  eq(purchaseOrderItems.purchaseOrderId, purchaseOrders.id),
                  query.purchaseRequestId
                    ? eq(
                        purchaseRequestItems.purchaseRequestId,
                        query.purchaseRequestId,
                      )
                    : undefined,
                  supplyKeyword
                    ? or(
                        unaccentILike(items.name, supplyKeyword),
                        unaccentILike(items.code, supplyKeyword),
                      )
                    : undefined,
                ),
              ),
          )
        : undefined,
      query.startDate
        ? gte(purchaseOrders.orderDate, query.startDate)
        : undefined,
      query.endDate
        ? lt(
            purchaseOrders.orderDate,
            new Date(query.endDate.getTime() + 24 * 60 * 60 * 1000),
          )
        : undefined,
    );

    const [idRows, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: purchaseOrders.id,
          itemCount: sql<number>`coalesce(${orderedAgg.itemCount}, 0)`.mapWith(
            Number,
          ),
          totalAmount: purchaseOrderGrandTotalSql(orderedAgg),
          orderedQuantity: refs.orderedQuantity,
          receivedQuantity: refs.receivedQuantity,
        })
        .from(purchaseOrders)
        .leftJoin(orderedAgg, eq(orderedAgg.purchaseOrderId, purchaseOrders.id))
        .leftJoin(
          receivedAgg,
          eq(receivedAgg.purchaseOrderId, purchaseOrders.id),
        )
        .where(where)
        .orderBy(desc(purchaseOrders.createdAt))
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db
        .select({ total: count() })
        .from(purchaseOrders)
        .leftJoin(orderedAgg, eq(orderedAgg.purchaseOrderId, purchaseOrders.id))
        .leftJoin(
          receivedAgg,
          eq(receivedAgg.purchaseOrderId, purchaseOrders.id),
        )
        .where(where),
    ]);

    const ids = idRows.map((idRow) => idRow.id);

    const entities = ids.length
      ? await this.db.query.purchaseOrders.findMany({
          where: { id: { in: ids } },
          with: {
            supplier: true,
            quotation: true,
            assignedUser: true,
            ordererBy: true,
            cancellerBy: true,
            creatorBy: true,
          },
        })
      : [];

    const purchaseRequestRows = ids.length
      ? await this.db
          .selectDistinct({
            purchaseOrderId: purchaseOrderItems.purchaseOrderId,
            id: purchaseRequests.id,
            code: purchaseRequests.code,
          })
          .from(purchaseOrderItems)
          .innerJoin(
            purchaseRequestItems,
            eq(
              purchaseRequestItems.id,
              purchaseOrderItems.purchaseRequestItemId,
            ),
          )
          .innerJoin(
            purchaseRequests,
            eq(purchaseRequests.id, purchaseRequestItems.purchaseRequestId),
          )
          .where(inArray(purchaseOrderItems.purchaseOrderId, ids))
      : [];

    const entityById = new Map(entities.map((entity) => [entity.id, entity]));
    const purchaseRequestsByOrderId = new Map<
      string,
      { id: string; code: string }[]
    >();
    for (const reference of purchaseRequestRows) {
      const orderRequests =
        purchaseRequestsByOrderId.get(reference.purchaseOrderId) ?? [];
      orderRequests.push({ id: reference.id, code: reference.code });
      purchaseRequestsByOrderId.set(reference.purchaseOrderId, orderRequests);
    }

    const pageOrders = idRows.flatMap((idRow) => {
      const entity = entityById.get(idRow.id);
      if (!entity) return [];
      return [
        {
          ...entity,
          itemCount: idRow.itemCount,
          totalAmount: idRow.totalAmount,
          progress: this.resolveOrderProgress(
            entity.status,
            idRow.orderedQuantity,
            idRow.receivedQuantity,
            entity.closedAt,
          ),
          purchaseRequests: purchaseRequestsByOrderId.get(idRow.id) ?? [],
        },
      ];
    });

    return new OffsetPaginatedDto(
      z.array(pagePurchaseOrderResSchema).parse(pageOrders),
      new OffsetPaginationDto(total, query),
    );
  }

  private buildProgressRefs(
    orderedAgg: ReturnType<typeof orderAggregateSubquery>,
    receivedAgg: ReturnType<typeof orderReceivedQuantitySubquery>,
  ): OrderProgressRefs {
    return {
      orderedQuantity:
        sql<number>`coalesce(${orderedAgg.orderedQuantity}, 0)`.mapWith(Number),
      receivedQuantity:
        sql<number>`coalesce(${receivedAgg.receivedQuantity}, 0)`.mapWith(
          Number,
        ),
    };
  }

  private resolveOrderProgress(
    status: PurchaseOrderStatus,
    orderedQuantity: number,
    receivedQuantity: number,
    closedAt: Date | null,
  ): PurchaseOrderProgress {
    if (status === PurchaseOrderStatus.CANCELLED) {
      return PurchaseOrderProgress.CANCELLED;
    }
    if (status === PurchaseOrderStatus.PENDING_CONFIRMATION) {
      return PurchaseOrderProgress.PENDING_CONFIRMATION;
    }
    if (
      closedAt ||
      (orderedQuantity > 0 && receivedQuantity >= orderedQuantity)
    ) {
      return PurchaseOrderProgress.COMPLETED;
    }
    if (receivedQuantity > 0) {
      return PurchaseOrderProgress.RECEIVING;
    }
    return PurchaseOrderProgress.ORDERED;
  }

  private buildProgressCondition(
    refs: OrderProgressRefs,
    progress: PurchaseOrderProgress,
  ): SQL {
    switch (progress) {
      case PurchaseOrderProgress.CANCELLED:
        return eq(purchaseOrders.status, PurchaseOrderStatus.CANCELLED);
      case PurchaseOrderProgress.PENDING_CONFIRMATION:
        return eq(
          purchaseOrders.status,
          PurchaseOrderStatus.PENDING_CONFIRMATION,
        );
      case PurchaseOrderProgress.COMPLETED:
        return sql`(
          ${purchaseOrders.status} = ${PurchaseOrderStatus.ORDERED}
          and (
            ${purchaseOrders.closedAt} is not null
            or (
              ${refs.orderedQuantity} > 0
              and ${refs.receivedQuantity} >= ${refs.orderedQuantity}
            )
          )
        )`;
      case PurchaseOrderProgress.RECEIVING:
        return sql`(
          ${purchaseOrders.status} = ${PurchaseOrderStatus.ORDERED}
          and ${purchaseOrders.closedAt} is null
          and ${refs.receivedQuantity} > 0
          and not (
            ${refs.orderedQuantity} > 0
            and ${refs.receivedQuantity} >= ${refs.orderedQuantity}
          )
        )`;
      case PurchaseOrderProgress.ORDERED:
        return sql`(
          ${purchaseOrders.status} = ${PurchaseOrderStatus.ORDERED}
          and ${purchaseOrders.closedAt} is null
          and ${refs.receivedQuantity} = 0
        )`;
    }
  }

  async getPurchaseOrder(purchaseOrderId: string): Promise<PurchaseOrderRes> {
    const order = await this.findPurchaseOrderDetail(purchaseOrderId);

    const [receivedQuantityByItemId, onHandByItemId] = await Promise.all([
      getReceivedQuantityByPurchaseOrderItemId(this.db, {
        purchaseOrderItemIds: order.items.map((item) => item.id),
        statuses: [InventoryDocumentStatus.POSTED],
      }),
      getOnHandQuantityByItemId(
        this.db,
        order.items.map((item) => item.purchaseRequestItem.item.id),
      ),
    ]);
    const actions = await this.resolveAvailableActions(
      order,
      receivedQuantityByItemId,
    );
    const amounts = calculatePurchaseOrderAmounts(order);
    const earlyClose = actions.canClose
      ? await this.previewEarlyCloseAmounts(order)
      : null;

    return purchaseOrderResSchema.parse({
      ...order,
      ...actions,
      ...amounts,
      earlyCloseTotalAmount: earlyClose?.totalAmount ?? null,
      progress: this.resolveOrderProgress(
        order.status,
        order.items.reduce((sum, item) => sum + item.quantity, 0),
        order.items.reduce(
          (sum, item) => sum + (receivedQuantityByItemId.get(item.id) ?? 0),
          0,
        ),
        order.closedAt,
      ),
      quotationStatus: order.quotation?.status ?? null,
      items: amounts.items.map((item) => ({
        ...item,
        earlyCloseAmount: earlyClose?.lineTotalByItemId.get(item.id) ?? null,
        receivedQuantity: receivedQuantityByItemId.get(item.id) ?? 0,
        onHand: onHandByItemId.get(item.purchaseRequestItem.item.id) ?? 0,
        neededDate: item.purchaseRequestItem.purchaseRequest.neededDate,
      })),
    });
  }

  private async previewEarlyCloseAmounts(order: PurchaseOrderDetailRow) {
    const settled = await calculateSettledAmounts(this.db, order);

    return {
      totalAmount: settled.totalAmount,
      lineTotalByItemId: new Map(
        settled.items.map((line) => [line.id, line.lineTotal]),
      ),
    };
  }

  private async findPurchaseOrderDetail(purchaseOrderId: string) {
    const order = await this.db.query.purchaseOrders.findFirst({
      where: { id: purchaseOrderId },
      with: {
        supplier: true,
        quotation: true,
        assignedUser: true,
        ordererBy: true,
        cancellerBy: true,
        closerBy: true,
        creatorBy: true,
        items: {
          with: {
            purchaseRequestItem: {
              with: {
                purchaseRequest: true,
                item: { with: { unit: true, imageFile: true } },
              },
            },
          },
        },
      },
    });

    if (!order) {
      throw new AppException(ErrorCode.E121, HttpStatus.NOT_FOUND);
    }

    return order;
  }

  private async resolveAvailableActions(
    order: PurchaseOrderDetailRow,
    receivedQuantityByItemId: Map<string, number>,
  ) {
    const close = await this.resolveEarlyCloseAvailability(
      order,
      receivedQuantityByItemId,
    );
    const reopen = await this.resolveQuotationReopenAvailability(order);

    return {
      canClose: close.isAllowed,
      closeBlockedBy: close.blockingDocuments,
      cancelBlockedBy: await this.findReceiptsBlockingCancel(order),
      canReopenQuotation: reopen.isAllowed,
      reopenBlockedBy: reopen.blockingDocuments,
    };
  }

  private async resolveEarlyCloseAvailability(
    order: PurchaseOrderDetailRow,
    receivedQuantityByItemId: Map<string, number>,
  ): Promise<ActionAvailability> {
    const isOrderOpen =
      order.status === PurchaseOrderStatus.ORDERED && !order.closedAt;
    const isPartiallyReceived =
      order.items.some(
        (line) => (receivedQuantityByItemId.get(line.id) ?? 0) > 0,
      ) &&
      order.items.some(
        (line) => (receivedQuantityByItemId.get(line.id) ?? 0) < line.quantity,
      );
    if (!isOrderOpen || !isPartiallyReceived) {
      return { isAllowed: false, blockingDocuments: [] };
    }

    const blockingDocuments = await this.findUnpostedReceipts(
      this.db,
      order.id,
      UNPOSTED_STATUSES,
    );
    return { isAllowed: blockingDocuments.length === 0, blockingDocuments };
  }

  private async findReceiptsBlockingCancel(
    order: PurchaseOrderDetailRow,
  ): Promise<{ id: string; code: string }[]> {
    if (order.status !== PurchaseOrderStatus.ORDERED) {
      return [];
    }

    return this.findUnpostedReceipts(
      this.db,
      order.id,
      CONFIRMED_UNPOSTED_STATUSES,
    );
  }

  private async resolveQuotationReopenAvailability(
    order: PurchaseOrderDetailRow,
  ): Promise<ActionAvailability> {
    const isQuotationReopenable =
      order.status !== PurchaseOrderStatus.CANCELLED &&
      order.quotation?.status === PurchaseQuotationStatus.APPROVED;
    if (!order.quotationId || !isQuotationReopenable) {
      return { isAllowed: false, blockingDocuments: [] };
    }

    const blockingDocuments = await this.findOtherOrderedOrders(
      this.db,
      order.quotationId,
      order.id,
    );
    return { isAllowed: blockingDocuments.length === 0, blockingDocuments };
  }

  async createPendingOrdersFromQuotation(
    tx: DbTransaction,
    input: CreatePendingOrdersFromQuotationInput,
  ): Promise<void> {
    const vatPercentByRequestItemId = await this.getDefaultVatPercents(
      tx,
      input.pendingOrders.flatMap(({ lines }) =>
        lines.map((line) => line.purchaseRequestItemId),
      ),
    );

    for (const { supplierId, currency, lines } of input.pendingOrders) {
      const code = await generateDocumentCode(tx, DocumentType.PURCHASE_ORDER);
      const orderDate = vnToday();
      const [order] = await tx
        .insert(purchaseOrders)
        .values({
          code,
          supplierId,
          quotationId: input.quotationId,
          currency,
          exchangeRate:
            currency === Currency.VND ? 1 : (input.exchangeRate ?? 1),
          orderDate,
          expectedDate: this.expectedDateFromLeadTime(orderDate, lines),
          createdBy: input.createdBy,
        })
        .returning({ id: purchaseOrders.id });

      await tx.insert(purchaseOrderItems).values(
        lines.map((line) => ({
          vatPercent: vatPercentByRequestItemId.get(
            line.purchaseRequestItemId,
          )!,
          purchaseOrderId: order.id,
          purchaseRequestItemId: line.purchaseRequestItemId,
          quotationItemSupplierId: line.quotationItemSupplierId,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          quotationUnit: line.quotationUnit,
          quotationQuantity: line.quotationQuantity,
          quantityAdjustmentReason: line.quantityAdjustmentReason,
        })),
      );
    }
  }

  async updatePurchaseOrder(
    purchaseOrderId: string,
    body: UpdatePurchaseOrderReq,
  ): Promise<void> {
    const order =
      await this.ensurePurchaseOrderPendingConfirmation(purchaseOrderId);

    if (body.assignedUserId) {
      await this.ensureAssignedUserExists(body.assignedUserId);
    }
    if (body.expectedDate && body.expectedDate < vnToday()) {
      throw new AppException(ErrorCode.E338, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    if (!hasFields(body)) {
      return;
    }

    const currency = body.currency ?? order.currency;
    const currencyChanged = currency !== order.currency;
    if (currencyChanged && currency !== Currency.VND && !body.exchangeRate) {
      throw new AppException(ErrorCode.E358, HttpStatus.UNPROCESSABLE_ENTITY);
    }

    const exchangeRate =
      currency === Currency.VND ? 1 : (body.exchangeRate ?? order.exchangeRate);
    const isRepricing = currencyChanged || exchangeRate !== order.exchangeRate;
    if (isRepricing && order.advancePaymentAmount > 0) {
      throw new AppException(ErrorCode.E359, HttpStatus.UNPROCESSABLE_ENTITY);
    }

    const conversionRate =
      currency === Currency.VND ? order.exchangeRate : exchangeRate;
    const convertedOtherCost = currencyChanged
      ? convertAmount(order.otherCost, currency, conversionRate)
      : undefined;
    const otherCost =
      body.otherCost !== undefined
        ? roundDecimal(body.otherCost, moneyDecimals(currency))
        : convertedOtherCost;

    await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(purchaseOrders)
        .set({
          ...body,
          exchangeRate:
            currencyChanged || body.exchangeRate !== undefined
              ? exchangeRate
              : undefined,
          otherCost,
        })
        .where(
          and(
            this.pendingConfirmationOrder(purchaseOrderId),
            eq(purchaseOrders.currency, order.currency),
            isRepricing
              ? eq(purchaseOrders.advancePaymentAmount, 0)
              : undefined,
          ),
        )
        .returning({ id: purchaseOrders.id });
      this.ensureRowChanged(updated);

      if (isRepricing) {
        await this.repriceOrderItems(tx, {
          purchaseOrderId,
          previousCurrency: order.currency,
          currency,
          conversionRate,
        });
      }
    });
  }

  private async repriceOrderItems(
    tx: DbTransaction,
    input: {
      purchaseOrderId: string;
      previousCurrency: Currency;
      currency: Currency;
      conversionRate: number;
    },
  ): Promise<void> {
    const orderItems = await tx.query.purchaseOrderItems.findMany({
      columns: { id: true, unitPrice: true },
      with: {
        quotationItemSupplier: {
          columns: { unitPrice: true, currency: true },
        },
      },
      where: { purchaseOrderId: input.purchaseOrderId },
    });

    for (const orderItem of orderItems) {
      const quote = orderItem.quotationItemSupplier;
      const source =
        quote?.unitPrice != null
          ? { unitPrice: quote.unitPrice, currency: quote.currency }
          : {
              unitPrice: orderItem.unitPrice,
              currency: input.previousCurrency,
            };
      if (source.unitPrice === null) {
        continue;
      }

      const unitPrice =
        source.currency === input.currency
          ? source.unitPrice
          : convertAmount(
              source.unitPrice,
              input.currency,
              input.conversionRate,
            );
      if (unitPrice === orderItem.unitPrice) {
        continue;
      }

      await tx
        .update(purchaseOrderItems)
        .set({ unitPrice })
        .where(eq(purchaseOrderItems.id, orderItem.id));
    }
  }

  async updatePurchaseOrderAdvancePayment(
    purchaseOrderId: string,
    body: UpdatePurchaseOrderAdvancePaymentReq,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const purchaseOrder = await tx.query.purchaseOrders.findFirst({
        columns: {
          status: true,
          currency: true,
          otherCost: true,
        },
        with: {
          items: {
            columns: {
              quantity: true,
              unitPrice: true,
              quotationQuantity: true,
              vatPercent: true,
            },
          },
        },
        where: { id: purchaseOrderId },
      });

      if (!purchaseOrder) {
        throw new AppException(ErrorCode.E121, HttpStatus.NOT_FOUND);
      }
      if (purchaseOrder.status === PurchaseOrderStatus.CANCELLED) {
        throw new AppException(ErrorCode.E313, HttpStatus.CONFLICT);
      }

      const decimals = moneyDecimals(purchaseOrder.currency);
      const advancePaymentAmount = roundDecimal(
        body.advancePaymentAmount,
        decimals,
      );
      const estimatedAmounts = calculatePurchaseOrderAmounts({
        ...purchaseOrder,
        advancePaymentAmount,
      });
      if (advancePaymentAmount > estimatedAmounts.totalAmount) {
        throw new AppException(ErrorCode.E312, HttpStatus.UNPROCESSABLE_ENTITY);
      }

      await tx
        .update(purchaseOrders)
        .set({
          advancePaymentAmount,
          advancePaymentNote: body.advancePaymentNote ?? null,
        })
        .where(eq(purchaseOrders.id, purchaseOrderId));
      await this.paymentRequestItemsService.refreshOrderAdvance(
        tx,
        purchaseOrderId,
        userId,
      );
    });
  }

  async updatePurchaseOrderItem(
    purchaseOrderId: string,
    purchaseOrderItemId: string,
    body: UpdatePurchaseOrderItemReq,
  ): Promise<void> {
    await this.ensurePurchaseOrderPendingConfirmation(purchaseOrderId);

    const item = await this.db.query.purchaseOrderItems.findFirst({
      columns: { id: true, quotationUnit: true },
      with: { purchaseOrder: { columns: { currency: true } } },
      where: { id: purchaseOrderItemId, purchaseOrderId },
    });

    if (!item) {
      throw new AppException(ErrorCode.E123, HttpStatus.NOT_FOUND);
    }
    if (body.quotationQuantity !== undefined && !item.quotationUnit) {
      throw new AppException(ErrorCode.E316, HttpStatus.UNPROCESSABLE_ENTITY);
    }

    if (hasFields(body)) {
      const updated = await this.db
        .update(purchaseOrderItems)
        .set({
          ...body,
          unitPrice:
            body.unitPrice === undefined
              ? undefined
              : roundDecimal(
                  body.unitPrice,
                  moneyDecimals(item.purchaseOrder.currency),
                ),
        })
        .where(
          and(
            eq(purchaseOrderItems.id, purchaseOrderItemId),
            exists(
              this.db
                .select({ one: sql`1` })
                .from(purchaseOrders)
                .where(this.pendingConfirmationOrder(purchaseOrderId)),
            ),
          ),
        )
        .returning({ id: purchaseOrderItems.id });
      this.ensureRowChanged(updated);
    }
  }

  async confirmPurchaseOrder(
    purchaseOrderId: string,
    userId: string,
  ): Promise<void> {
    await this.ensurePurchaseOrderPendingConfirmation(purchaseOrderId);

    const order = await this.db.query.purchaseOrders.findFirst({
      columns: {
        expectedDate: true,
        paymentTerm: true,
      },
      where: { id: purchaseOrderId },
    });

    if (!order?.expectedDate) {
      throw new AppException(ErrorCode.E134, HttpStatus.BAD_REQUEST);
    }
    if (!order.paymentTerm) {
      throw new AppException(ErrorCode.E156, HttpStatus.BAD_REQUEST);
    }

    const orderItems = await this.db.query.purchaseOrderItems.findMany({
      columns: { unitPrice: true },
      where: { purchaseOrderId },
    });

    if (orderItems.some((item) => item.unitPrice === null)) {
      throw new AppException(ErrorCode.E135, HttpStatus.BAD_REQUEST);
    }

    const confirmed = await this.db
      .update(purchaseOrders)
      .set({
        status: PurchaseOrderStatus.ORDERED,
        orderedBy: userId,
        orderedAt: new Date(),
        assignedUserId: sql`COALESCE(${purchaseOrders.assignedUserId}, ${userId})`,
      })
      .where(this.pendingConfirmationOrder(purchaseOrderId))
      .returning({ id: purchaseOrders.id });
    this.ensureRowChanged(confirmed);
  }

  async cancelPurchaseOrder(
    purchaseOrderId: string,
    body: CancelPurchaseOrderReq,
    userId: string,
  ): Promise<void> {
    const order = await this.ensurePurchaseOrderCancellable(purchaseOrderId);

    await this.db.transaction(async (tx) => {
      if (order.quotationId) {
        await this.lockOrdersOfQuotation(tx, order.quotationId);
      } else {
        await lockPurchaseOrders(tx, [purchaseOrderId]);
      }
      await this.ensureNoGoodsArrived(tx, purchaseOrderId);

      await this.cancelLinkedDocuments(tx, order, userId);

      const cancelled = await tx
        .update(purchaseOrders)
        .set({
          status: PurchaseOrderStatus.CANCELLED,
          cancelledBy: userId,
          cancelledAt: new Date(),
          cancellationReason: body.reason,
        })
        .where(
          and(
            eq(purchaseOrders.id, purchaseOrderId),
            ne(purchaseOrders.status, PurchaseOrderStatus.CANCELLED),
          ),
        )
        .returning({ id: purchaseOrders.id });
      this.ensureRowChanged(cancelled);

      await this.settleQuotationAfterCancel(tx, order, body, userId);
    });
  }

  private async ensureNoGoodsArrived(
    tx: DbTransaction,
    purchaseOrderId: string,
  ): Promise<void> {
    if (await this.hasReceivedGoods(tx, purchaseOrderId)) {
      throw new AppException(ErrorCode.E124, HttpStatus.CONFLICT);
    }

    const confirmedReceipts = await this.findUnpostedReceipts(
      tx,
      purchaseOrderId,
      CONFIRMED_UNPOSTED_STATUSES,
    );
    if (confirmedReceipts.length) {
      throw new AppException(ErrorCode.E285, HttpStatus.CONFLICT);
    }
  }

  private async cancelLinkedDocuments(
    tx: DbTransaction,
    order: { id: string; code: string },
    userId: string,
  ): Promise<void> {
    await this.paymentRequestsService.releaseOrder(
      tx,
      order.id,
      userId,
      `PO ${order.code} bị huỷ`,
    );

    const draftReceipts = await tx
      .select({ id: inventoryReceipts.id })
      .from(inventoryReceipts)
      .where(
        and(
          inArray(
            inventoryReceipts.id,
            receiptIdsOfPurchaseOrder(tx, order.id),
          ),
          eq(inventoryReceipts.status, InventoryDocumentStatus.DRAFT),
        ),
      )
      .for('update');
    if (!draftReceipts.length) {
      return;
    }

    const draftReceiptIds = draftReceipts.map(
      (draftReceipt) => draftReceipt.id,
    );
    await tx
      .delete(inventoryReceiptItems)
      .where(
        and(
          inArray(inventoryReceiptItems.receiptId, draftReceiptIds),
          inArray(
            inventoryReceiptItems.purchaseOrderItemId,
            tx
              .select({ id: purchaseOrderItems.id })
              .from(purchaseOrderItems)
              .where(eq(purchaseOrderItems.purchaseOrderId, order.id)),
          ),
        ),
      );

    await tx
      .update(inventoryReceipts)
      .set({ status: InventoryDocumentStatus.CANCELLED })
      .where(
        and(
          inArray(inventoryReceipts.id, draftReceiptIds),
          notExists(
            tx
              .select({ one: sql`1` })
              .from(inventoryReceiptItems)
              .where(eq(inventoryReceiptItems.receiptId, inventoryReceipts.id)),
          ),
        ),
      );
  }

  private async settleQuotationAfterCancel(
    tx: DbTransaction,
    order: CancellableOrder,
    body: CancelPurchaseOrderReq,
    userId: string,
  ): Promise<void> {
    const quotationId = order.quotationId;
    if (
      !quotationId ||
      order.quotation?.status !== PurchaseQuotationStatus.APPROVED
    ) {
      return;
    }

    if (body.reopenQuotation === true) {
      const blockers = await this.findOtherOrderedOrders(
        tx,
        quotationId,
        order.id,
      );
      if (blockers.length) {
        throw new AppException(ErrorCode.E133, HttpStatus.CONFLICT);
      }
      await this.revertQuotationToDraft(tx, quotationId);
      return;
    }

    if (await this.hasActiveOrders(tx, quotationId)) {
      return;
    }
    await tx
      .update(purchaseQuotations)
      .set({
        status: PurchaseQuotationStatus.CANCELLED,
        cancelledBy: userId,
        cancelledAt: new Date(),
        cancellationReason: `Huỷ đơn đặt hàng NCC ${order.code}: ${body.reason}`,
      })
      .where(eq(purchaseQuotations.id, quotationId));
  }

  private async hasActiveOrders(
    executor: Database | DbTransaction,
    quotationId: string,
  ): Promise<boolean> {
    const [{ total }] = await executor
      .select({ total: count() })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.quotationId, quotationId),
          ne(purchaseOrders.status, PurchaseOrderStatus.CANCELLED),
        ),
      );

    return total > 0;
  }

  async revertQuotationToDraft(
    tx: DbTransaction,
    quotationId: string,
  ): Promise<void> {
    await this.deletePendingOrdersByQuotation(tx, quotationId);

    await tx
      .update(purchaseQuotationItemSuppliers)
      .set({ selectedBy: null, selectedAt: null })
      .where(
        inArray(
          purchaseQuotationItemSuppliers.quotationItemId,
          tx
            .select({ id: purchaseQuotationItems.id })
            .from(purchaseQuotationItems)
            .where(eq(purchaseQuotationItems.quotationId, quotationId)),
        ),
      );

    await tx
      .update(purchaseQuotations)
      .set({
        status: PurchaseQuotationStatus.DRAFT,
        approvedBy: null,
        approvedAt: null,
      })
      .where(eq(purchaseQuotations.id, quotationId));
  }

  private findOtherOrderedOrders(
    executor: Database | DbTransaction,
    quotationId: string,
    excludeOrderId: string,
  ): Promise<{ id: string; code: string }[]> {
    return executor
      .select({ id: purchaseOrders.id, code: purchaseOrders.code })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.quotationId, quotationId),
          eq(purchaseOrders.status, PurchaseOrderStatus.ORDERED),
          ne(purchaseOrders.id, excludeOrderId),
        ),
      );
  }

  async closePurchaseOrder(
    purchaseOrderId: string,
    body: ClosePurchaseOrderReq,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lockOrderForEarlyClose(tx, purchaseOrderId);

      const {
        lines,
        receivedQuantityByItemId,
        billedQuotationQuantityByItemId,
      } = await this.loadLinesWithReceivedQuantity(tx, purchaseOrderId);
      const underReceivedLines = lines.filter(
        (line) => (receivedQuantityByItemId.get(line.id) ?? 0) < line.quantity,
      );
      const hasReceivedAny = lines.some(
        (line) => (receivedQuantityByItemId.get(line.id) ?? 0) > 0,
      );
      if (!underReceivedLines.length || !hasReceivedAny) {
        throw new AppException(ErrorCode.E286, HttpStatus.BAD_REQUEST);
      }

      await this.reduceLinesToReceivedQuantity(
        tx,
        underReceivedLines,
        receivedQuantityByItemId,
        billedQuotationQuantityByItemId,
        body.reason,
      );

      await tx
        .update(purchaseOrders)
        .set({
          closedBy: userId,
          closedAt: new Date(),
          closureReason: body.reason,
        })
        .where(eq(purchaseOrders.id, purchaseOrderId));
    });
  }

  private async lockOrderForEarlyClose(
    tx: DbTransaction,
    purchaseOrderId: string,
  ): Promise<void> {
    const [order] = await tx
      .select({
        status: purchaseOrders.status,
        closedAt: purchaseOrders.closedAt,
      })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, purchaseOrderId))
      .for('update');

    if (!order) {
      throw new AppException(ErrorCode.E121, HttpStatus.NOT_FOUND);
    }
    if (order.status !== PurchaseOrderStatus.ORDERED || order.closedAt) {
      throw new AppException(ErrorCode.E122, HttpStatus.CONFLICT);
    }
    if (
      (await this.findUnpostedReceipts(tx, purchaseOrderId, UNPOSTED_STATUSES))
        .length
    ) {
      throw new AppException(ErrorCode.E285, HttpStatus.CONFLICT);
    }
  }

  private async loadLinesWithReceivedQuantity(
    tx: DbTransaction,
    purchaseOrderId: string,
  ) {
    const lines = await tx
      .select({
        id: purchaseOrderItems.id,
        quantity: purchaseOrderItems.quantity,
      })
      .from(purchaseOrderItems)
      .where(eq(purchaseOrderItems.purchaseOrderId, purchaseOrderId));

    const receivedQuantityByItemId =
      await getReceivedQuantityByPurchaseOrderItemId(tx, {
        purchaseOrderItemIds: lines.map((line) => line.id),
        statuses: [InventoryDocumentStatus.POSTED],
      });
    const billedQuotationQuantityByItemId =
      await getBilledQuotationQuantityByPurchaseOrderItemId(
        tx,
        lines.map((line) => line.id),
      );

    return {
      lines,
      receivedQuantityByItemId,
      billedQuotationQuantityByItemId,
    };
  }

  private async reduceLinesToReceivedQuantity(
    tx: DbTransaction,
    underReceivedLines: { id: string; quantity: number }[],
    receivedQuantityByItemId: Map<string, number>,
    billedQuotationQuantityByItemId: Map<string, number>,
    reason: string,
  ): Promise<void> {
    const notReceivedLineIds = underReceivedLines
      .filter((line) => !receivedQuantityByItemId.has(line.id))
      .map((line) => line.id);
    if (notReceivedLineIds.length) {
      await tx
        .delete(purchaseOrderItems)
        .where(inArray(purchaseOrderItems.id, notReceivedLineIds));
    }

    for (const line of underReceivedLines) {
      const received = receivedQuantityByItemId.get(line.id);
      if (!received) continue;

      await setClosedLineToReceived(tx, {
        purchaseOrderItemId: line.id,
        receivedQuantity: received,
        billedQuotationQuantity: billedQuotationQuantityByItemId.get(line.id),
        adjustmentReason: `Đóng sớm: đặt ${line.quantity}, nhận ${received}. ${reason}`,
      });
    }
  }

  private async findUnpostedReceipts(
    executor: Database | DbTransaction,
    purchaseOrderId: string,
    statuses: InventoryDocumentStatus[],
  ): Promise<{ id: string; code: string }[]> {
    return executor
      .select({ id: inventoryReceipts.id, code: inventoryReceipts.code })
      .from(inventoryReceipts)
      .where(
        and(
          inArray(
            inventoryReceipts.id,
            receiptIdsOfPurchaseOrder(executor, purchaseOrderId),
          ),
          inArray(inventoryReceipts.status, statuses),
        ),
      );
  }

  private pendingConfirmationOrder(purchaseOrderId: string) {
    return and(
      eq(purchaseOrders.id, purchaseOrderId),
      eq(purchaseOrders.status, PurchaseOrderStatus.PENDING_CONFIRMATION),
    );
  }

  private ensureRowChanged(rows: unknown[]): void {
    if (!rows.length) {
      throw new AppException(ErrorCode.E122, HttpStatus.CONFLICT);
    }
  }

  private async ensurePurchaseOrderPendingConfirmation(
    purchaseOrderId: string,
  ) {
    const order = await this.db.query.purchaseOrders.findFirst({
      columns: {
        id: true,
        status: true,
        currency: true,
        exchangeRate: true,
        otherCost: true,
        advancePaymentAmount: true,
      },
      where: { id: purchaseOrderId },
    });

    if (!order) {
      throw new AppException(ErrorCode.E121, HttpStatus.NOT_FOUND);
    }

    if (order.status !== PurchaseOrderStatus.PENDING_CONFIRMATION) {
      throw new AppException(ErrorCode.E122, HttpStatus.CONFLICT);
    }

    return order;
  }

  private async ensurePurchaseOrderCancellable(purchaseOrderId: string) {
    const order = await this.db.query.purchaseOrders.findFirst({
      columns: { id: true, status: true, code: true, quotationId: true },
      with: { quotation: { columns: { status: true } } },
      where: { id: purchaseOrderId },
    });

    if (!order) {
      throw new AppException(ErrorCode.E121, HttpStatus.NOT_FOUND);
    }

    if (order.status === PurchaseOrderStatus.CANCELLED) {
      throw new AppException(ErrorCode.E122, HttpStatus.CONFLICT);
    }

    return order;
  }

  private async getDefaultVatPercents(
    tx: DbTransaction,
    purchaseRequestItemIds: string[],
  ): Promise<Map<string, number>> {
    const requestItemVatRates = await tx
      .select({
        purchaseRequestItemId: purchaseRequestItems.id,
        vatPercent: items.vatPercent,
      })
      .from(purchaseRequestItems)
      .innerJoin(items, eq(items.id, purchaseRequestItems.itemId))
      .where(inArray(purchaseRequestItems.id, purchaseRequestItemIds));

    return new Map(
      requestItemVatRates.map(({ purchaseRequestItemId, vatPercent }) => [
        purchaseRequestItemId,
        vatPercent,
      ]),
    );
  }

  private async ensureAssignedUserExists(
    assignedUserId: string,
  ): Promise<void> {
    const existing = await this.db.query.users.findFirst({
      columns: { id: true },
      where: { id: assignedUserId },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E136, HttpStatus.NOT_FOUND);
    }
  }

  private async hasReceivedGoods(
    executor: Database | DbTransaction,
    purchaseOrderId: string,
  ): Promise<boolean> {
    const receivedAgg = orderReceivedQuantitySubquery(executor);
    const [received] = await executor
      .select({ quantity: receivedAgg.receivedQuantity })
      .from(receivedAgg)
      .where(eq(receivedAgg.purchaseOrderId, purchaseOrderId));

    return (received?.quantity ?? 0) > 0;
  }

  private expectedDateFromLeadTime(
    orderDate: Date,
    lines: PurchaseOrderPendingLine[],
  ): Date | null {
    const leadTimes = lines
      .map((line) => line.leadTimeDays)
      .filter((leadTimeDays) => leadTimeDays !== null);

    if (!leadTimes.length) {
      return null;
    }

    const maxLeadTimeDays = Math.max(...leadTimes);
    return new Date(
      orderDate.getTime() + maxLeadTimeDays * 24 * 60 * 60 * 1000,
    );
  }

  async lockOrdersOfQuotation(
    tx: DbTransaction,
    quotationId: string,
  ): Promise<void> {
    await lockPurchaseOrders(
      tx,
      new QueryBuilder()
        .select({ id: purchaseOrders.id })
        .from(purchaseOrders)
        .where(eq(purchaseOrders.quotationId, quotationId)),
    );
  }

  async hasOrderedOrdersForQuotation(
    quotationId: string,
    executor: Database | DbTransaction = this.db,
  ): Promise<boolean> {
    const [{ total }] = await executor
      .select({ total: count() })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.quotationId, quotationId),
          eq(purchaseOrders.status, PurchaseOrderStatus.ORDERED),
        ),
      );

    return total > 0;
  }

  async deletePendingOrdersByQuotation(
    tx: DbTransaction,
    quotationId: string,
  ): Promise<void> {
    await tx
      .delete(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.quotationId, quotationId),
          eq(purchaseOrders.status, PurchaseOrderStatus.PENDING_CONFIRMATION),
        ),
      );
  }
}
