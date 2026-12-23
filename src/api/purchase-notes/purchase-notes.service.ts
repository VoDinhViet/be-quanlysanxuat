import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, inArray, or, sql } from 'drizzle-orm';

import type { Database } from '../../database/database.type.js';
import {
  inventoryReceiptItems,
  inventoryReceipts,
  orders,
  productionOrders,
  purchaseOrderItems,
  purchaseOrders,
  purchaseQuotationItemAllocations,
  purchaseQuotationItemSuppliers,
  purchaseQuotationItems,
  purchaseQuotations,
  purchaseRequestItems,
  purchaseRequests,
} from '../../database/schemas/index.js';
import {
  purchaseChainNotesResSchema,
  type PurchaseChainNotesRes,
} from './schemas/purchase-chain-notes.res.schema.js';

type ChainIds = {
  requestIds: string[];
  quotationIds: string[];
  orderIds: string[];
  receiptIds: string[];
};

@Injectable()
export class PurchaseNotesService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getChainNotesFromRequest(
    requestId: string,
  ): Promise<PurchaseChainNotesRes> {
    const { itemIds } = await this.linkRequestItemsAndRequests([requestId], []);
    const { quotationIds } = await this.linkRequestItemsAndQuotations(
      itemIds,
      [],
    );
    const { orderIds } = await this.linkRequestItemsAndOrders(itemIds, []);
    const { receiptIds } = await this.linkReceiptsAndRequestsOrOrders(
      [],
      [requestId],
      orderIds,
    );

    return this.selectNotesByIds({
      requestIds: [requestId],
      quotationIds,
      orderIds,
      receiptIds,
    });
  }

  async getChainNotesFromQuotation(
    quotationId: string,
  ): Promise<PurchaseChainNotesRes> {
    const { itemIds } = await this.linkRequestItemsAndQuotations(
      [],
      [quotationId],
    );
    const { requestIds } = await this.linkRequestItemsAndRequests([], itemIds);
    const { orderIds } = await this.linkOrdersAndQuotations([], [quotationId]);
    const { receiptIds } = await this.linkReceiptsAndRequestsOrOrders(
      [],
      requestIds,
      orderIds,
    );

    return this.selectNotesByIds({
      requestIds,
      quotationIds: [quotationId],
      orderIds,
      receiptIds,
    });
  }

  async getChainNotesFromOrder(
    orderId: string,
  ): Promise<PurchaseChainNotesRes> {
    const { itemIds } = await this.linkRequestItemsAndOrders([], [orderId]);
    const { requestIds } = await this.linkRequestItemsAndRequests([], itemIds);
    const { quotationIds } = await this.linkOrdersAndQuotations([orderId], []);
    const { receiptIds } = await this.linkReceiptsAndRequestsOrOrders(
      [],
      requestIds,
      [orderId],
    );

    return this.selectNotesByIds({
      requestIds,
      quotationIds,
      orderIds: [orderId],
      receiptIds,
    });
  }

  async getChainNotesFromReceipt(
    receiptId: string,
  ): Promise<PurchaseChainNotesRes> {
    const { requestIds: seedRequestIds, orderIds: seedOrderIds } =
      await this.linkReceiptsAndRequestsOrOrders([receiptId], [], []);
    const { itemIds } = await this.linkRequestItemsAndOrders([], seedOrderIds);
    const { requestIds: requestIdsViaItems } =
      await this.linkRequestItemsAndRequests([], itemIds);
    const requestIds = [...new Set([...seedRequestIds, ...requestIdsViaItems])];
    const { quotationIds } = await this.linkOrdersAndQuotations(
      seedOrderIds,
      [],
    );

    return this.selectNotesByIds({
      requestIds,
      quotationIds,
      orderIds: seedOrderIds,
      receiptIds: [receiptId],
    });
  }

  private async linkRequestItemsAndRequests(
    requestIds: string[],
    itemIds: string[],
  ): Promise<{ requestIds: string[]; itemIds: string[] }> {
    if (!requestIds.length && !itemIds.length) {
      return { requestIds: [], itemIds: [] };
    }

    const requestItems = await this.db
      .select({
        itemId: purchaseRequestItems.id,
        requestId: purchaseRequestItems.purchaseRequestId,
      })
      .from(purchaseRequestItems)
      .where(
        or(
          requestIds.length
            ? inArray(purchaseRequestItems.purchaseRequestId, requestIds)
            : undefined,
          itemIds.length
            ? inArray(purchaseRequestItems.id, itemIds)
            : undefined,
        ),
      );

    return {
      requestIds: [...new Set(requestItems.map((row) => row.requestId))],
      itemIds: [...new Set(requestItems.map((row) => row.itemId))],
    };
  }

  private async linkRequestItemsAndQuotations(
    itemIds: string[],
    quotationIds: string[],
  ): Promise<{ itemIds: string[]; quotationIds: string[] }> {
    if (!itemIds.length && !quotationIds.length) {
      return { itemIds: [], quotationIds: [] };
    }

    const allocations = await this.db
      .select({
        itemId: purchaseQuotationItemAllocations.purchaseRequestItemId,
        quotationId: purchaseQuotationItems.quotationId,
      })
      .from(purchaseQuotationItemAllocations)
      .innerJoin(
        purchaseQuotationItems,
        eq(
          purchaseQuotationItems.id,
          purchaseQuotationItemAllocations.quotationItemId,
        ),
      )
      .where(
        or(
          itemIds.length
            ? inArray(
                purchaseQuotationItemAllocations.purchaseRequestItemId,
                itemIds,
              )
            : undefined,
          quotationIds.length
            ? inArray(purchaseQuotationItems.quotationId, quotationIds)
            : undefined,
        ),
      );

    return {
      itemIds: [...new Set(allocations.map((row) => row.itemId))],
      quotationIds: [...new Set(allocations.map((row) => row.quotationId))],
    };
  }

  private async linkRequestItemsAndOrders(
    itemIds: string[],
    orderIds: string[],
  ): Promise<{ itemIds: string[]; orderIds: string[] }> {
    if (!itemIds.length && !orderIds.length) {
      return { itemIds: [], orderIds: [] };
    }

    const orderItems = await this.db
      .select({
        itemId: purchaseOrderItems.purchaseRequestItemId,
        orderId: purchaseOrderItems.purchaseOrderId,
      })
      .from(purchaseOrderItems)
      .where(
        or(
          itemIds.length
            ? inArray(purchaseOrderItems.purchaseRequestItemId, itemIds)
            : undefined,
          orderIds.length
            ? inArray(purchaseOrderItems.purchaseOrderId, orderIds)
            : undefined,
        ),
      );

    return {
      itemIds: [...new Set(orderItems.map((row) => row.itemId))],
      orderIds: [...new Set(orderItems.map((row) => row.orderId))],
    };
  }

  private async linkOrdersAndQuotations(
    orderIds: string[],
    quotationIds: string[],
  ): Promise<{ orderIds: string[]; quotationIds: string[] }> {
    if (!orderIds.length && !quotationIds.length) {
      return { orderIds: [], quotationIds: [] };
    }

    const [ordersApprovedFromQuotation, ordersUsingQuotedSupplier] =
      await Promise.all([
        this.db
          .select({
            orderId: purchaseOrders.id,
            quotationId: purchaseOrders.quotationId,
          })
          .from(purchaseOrders)
          .where(
            or(
              orderIds.length
                ? inArray(purchaseOrders.id, orderIds)
                : undefined,
              quotationIds.length
                ? inArray(purchaseOrders.quotationId, quotationIds)
                : undefined,
            ),
          ),
        this.db
          .select({
            orderId: purchaseOrderItems.purchaseOrderId,
            quotationId: purchaseQuotationItems.quotationId,
          })
          .from(purchaseOrderItems)
          .innerJoin(
            purchaseQuotationItemSuppliers,
            eq(
              purchaseQuotationItemSuppliers.id,
              purchaseOrderItems.quotationItemSupplierId,
            ),
          )
          .innerJoin(
            purchaseQuotationItems,
            eq(
              purchaseQuotationItems.id,
              purchaseQuotationItemSuppliers.quotationItemId,
            ),
          )
          .where(
            or(
              orderIds.length
                ? inArray(purchaseOrderItems.purchaseOrderId, orderIds)
                : undefined,
              quotationIds.length
                ? inArray(purchaseQuotationItems.quotationId, quotationIds)
                : undefined,
            ),
          ),
      ]);

    return {
      orderIds: [
        ...new Set([
          ...ordersApprovedFromQuotation.map((row) => row.orderId),
          ...ordersUsingQuotedSupplier.map((row) => row.orderId),
        ]),
      ],
      quotationIds: [
        ...new Set(
          [
            ...ordersApprovedFromQuotation.map((row) => row.quotationId),
            ...ordersUsingQuotedSupplier.map((row) => row.quotationId),
          ].filter((id): id is string => id !== null),
        ),
      ],
    };
  }

  private async linkReceiptsAndRequestsOrOrders(
    receiptIds: string[],
    requestIds: string[],
    orderIds: string[],
  ): Promise<{
    receiptIds: string[];
    requestIds: string[];
    orderIds: string[];
  }> {
    if (!receiptIds.length && !requestIds.length && !orderIds.length) {
      return { receiptIds: [], requestIds: [], orderIds: [] };
    }

    const [receiptsLinkedDirectly, receiptsLinkedViaReceivedItems] =
      await Promise.all([
        receiptIds.length || requestIds.length
          ? this.db
              .select({
                receiptId: inventoryReceipts.id,
                requestId: inventoryReceipts.purchaseRequestId,
              })
              .from(inventoryReceipts)
              .where(
                or(
                  receiptIds.length
                    ? inArray(inventoryReceipts.id, receiptIds)
                    : undefined,
                  requestIds.length
                    ? inArray(inventoryReceipts.purchaseRequestId, requestIds)
                    : undefined,
                ),
              )
          : Promise.resolve(
              [] as { receiptId: string; requestId: string | null }[],
            ),
        receiptIds.length || orderIds.length
          ? this.db
              .select({
                receiptId: inventoryReceiptItems.receiptId,
                orderId: purchaseOrderItems.purchaseOrderId,
              })
              .from(inventoryReceiptItems)
              .innerJoin(
                purchaseOrderItems,
                eq(
                  purchaseOrderItems.id,
                  inventoryReceiptItems.purchaseOrderItemId,
                ),
              )
              .where(
                or(
                  receiptIds.length
                    ? inArray(inventoryReceiptItems.receiptId, receiptIds)
                    : undefined,
                  orderIds.length
                    ? inArray(purchaseOrderItems.purchaseOrderId, orderIds)
                    : undefined,
                ),
              )
          : Promise.resolve([] as { receiptId: string; orderId: string }[]),
      ]);

    return {
      receiptIds: [
        ...new Set([
          ...receiptsLinkedDirectly.map((row) => row.receiptId),
          ...receiptsLinkedViaReceivedItems.map((row) => row.receiptId),
        ]),
      ],
      requestIds: [
        ...new Set(
          receiptsLinkedDirectly
            .map((row) => row.requestId)
            .filter((id): id is string => id !== null),
        ),
      ],
      orderIds: [
        ...new Set(receiptsLinkedViaReceivedItems.map((row) => row.orderId)),
      ],
    };
  }

  private async selectNotesByIds(
    ids: ChainIds,
  ): Promise<PurchaseChainNotesRes> {
    const [
      purchaseRequestNotes,
      quotationNotes,
      purchaseOrderNotes,
      inventoryReceiptNotes,
    ] = await Promise.all([
      ids.requestIds.length
        ? this.db
            .select({
              id: purchaseRequests.id,
              code: purchaseRequests.code,
              note: sql<
                string | null
              >`coalesce(${purchaseRequests.note}, ${orders.buyerPoNo})`,
            })
            .from(purchaseRequests)
            .leftJoin(
              productionOrders,
              eq(productionOrders.id, purchaseRequests.productionOrderId),
            )
            .leftJoin(orders, eq(orders.id, productionOrders.orderId))
            .where(inArray(purchaseRequests.id, ids.requestIds))
        : [],
      ids.quotationIds.length
        ? this.db
            .select({
              id: purchaseQuotations.id,
              code: purchaseQuotations.code,
              note: purchaseQuotations.note,
            })
            .from(purchaseQuotations)
            .where(inArray(purchaseQuotations.id, ids.quotationIds))
        : [],
      ids.orderIds.length
        ? this.db
            .select({
              id: purchaseOrders.id,
              code: purchaseOrders.code,
              note: purchaseOrders.note,
            })
            .from(purchaseOrders)
            .where(inArray(purchaseOrders.id, ids.orderIds))
        : [],
      ids.receiptIds.length
        ? this.db
            .select({
              id: inventoryReceipts.id,
              code: inventoryReceipts.code,
              note: inventoryReceipts.note,
            })
            .from(inventoryReceipts)
            .where(inArray(inventoryReceipts.id, ids.receiptIds))
        : [],
    ]);

    return purchaseChainNotesResSchema.parse({
      purchaseRequests: purchaseRequestNotes,
      quotations: quotationNotes,
      purchaseOrders: purchaseOrderNotes,
      inventoryReceipts: inventoryReceiptNotes,
    });
  }
}
