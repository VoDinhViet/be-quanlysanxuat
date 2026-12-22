import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { asNumber, asText } from '../../common/summary/summary.sql.js';
import type { DbTransaction } from '../../database/database.type.js';
import {
  bomLines,
  inventoryBalances,
  items,
  operations,
  productOperations,
  purchaseOrderItems,
  purchaseOrders,
  purchaseRequestItems,
  purchaseRequests,
  PurchaseRequestStatus,
} from '../../database/schemas/index.js';
import {
  itemAndParentProductIdsQuery,
  productTreeIdsQuery,
} from '../boms/product-structure.query.js';
import { isOpenPurchaseOrder } from '../purchase-orders/purchase-orders.predicate.js';
import {
  BOM_TREE_LIMIT,
  TRACE_STEP_LIMIT,
  TraceStep,
} from './traces.constant.js';
import { NO_NUMBER, NO_TEXT, toStep } from './traces.shared.query.js';
import type { TraceStepRow } from './traces.shared.query.js';

// Một mã có thể có nhiều revision; truy vết chỉ lấy vài revision mới nhất
const MAX_MATCHED_ITEMS = 3;
const OPEN_REQUEST_STATUSES = [
  PurchaseRequestStatus.DRAFT,
  PurchaseRequestStatus.PENDING_APPROVAL,
  PurchaseRequestStatus.APPROVED,
];

const productItems = alias(items, 'product_item');

/** Vật tư hoặc sản phẩm theo mã; `quantity` là tồn kho hiện tại, `note` ghi tên và tồn tối thiểu. */
export function findItemsByCode(
  tx: DbTransaction,
  itemCode: string,
): Promise<TraceStepRow[]> {
  return tx
    .select({
      id: items.id,
      step: toStep(TraceStep.ITEM),
      code: items.code,
      status: asText(items.status),
      dueDate: NO_TEXT,
      // Tồn cộng cả hai ngăn OK/NG; chỉ tra vài mã nên cộng theo mã thay vì gộp cả bảng tồn.
      quantity: asNumber(
        sql<number>`coalesce((select sum(${inventoryBalances.quantity}) from ${inventoryBalances} where ${inventoryBalances.itemId} = ${items.id}), 0)`,
      ),
      parentCode: asText(items.type),
      note: sql<
        string | null
      >`concat_ws(', ', ${items.name}, 'min stock ' || ${items.minStock}::float8)`,
    })
    .from(items)
    .where(and(isNull(items.deletedAt), eq(items.code, itemCode)))
    .orderBy(desc(items.revision))
    .limit(MAX_MATCHED_ITEMS);
}

/** Sản phẩm có item trong BOM, trực tiếp hoặc qua sản phẩm con: mỗi dòng là một sản phẩm cha,
 * `parentCode` là mã item hay sản phẩm con nó chứa, `quantity` là định mức trên một sản phẩm. */
export function findProductsUsingItems(
  tx: DbTransaction,
  itemIds: string[],
): Promise<TraceStepRow[]> {
  const material = alias(items, 'material');
  return tx
    .select({
      id: items.id,
      step: toStep(TraceStep.BOM),
      code: items.code,
      status: asText(items.status),
      dueDate: NO_TEXT,
      quantity: asNumber(bomLines.quantity),
      parentCode: material.code,
      note: items.name,
    })
    .from(bomLines)
    .innerJoin(items, eq(items.id, bomLines.productId))
    .innerJoin(material, eq(material.id, bomLines.itemId))
    .where(
      and(
        sql`${bomLines.itemId} in ${itemAndParentProductIdsQuery(itemIds)}`,
        isNull(items.deletedAt),
        isNull(bomLines.deletedAt),
      ),
    )
    .orderBy(asc(items.code))
    .limit(TRACE_STEP_LIMIT);
}

/** Đề nghị mua còn đang xử lý có chứa vật tư: id đề nghị, dùng làm điều kiện cho `findPurchaseRequests`. */
export function openPurchaseRequestIdsOfItems(
  tx: DbTransaction,
  itemIds: string[],
) {
  return tx
    .select({ id: purchaseRequestItems.purchaseRequestId })
    .from(purchaseRequestItems)
    .innerJoin(
      purchaseRequests,
      eq(purchaseRequests.id, purchaseRequestItems.purchaseRequestId),
    )
    .where(
      and(
        inArray(purchaseRequestItems.itemId, itemIds),
        isNull(purchaseRequestItems.cancelledAt),
        isNull(purchaseRequests.archivedAt),
        inArray(purchaseRequests.status, OPEN_REQUEST_STATUSES),
      ),
    );
}

/** Đơn mua còn mở có chứa vật tư: id đơn mua, dùng làm điều kiện cho `findPurchaseOrders`. */
export function openPurchaseOrderIdsOfItems(
  tx: DbTransaction,
  itemIds: string[],
) {
  return tx
    .select({ id: purchaseOrderItems.purchaseOrderId })
    .from(purchaseOrderItems)
    .innerJoin(
      purchaseOrders,
      eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId),
    )
    .innerJoin(
      purchaseRequestItems,
      eq(purchaseRequestItems.id, purchaseOrderItems.purchaseRequestItemId),
    )
    .where(
      and(inArray(purchaseRequestItems.itemId, itemIds), isOpenPurchaseOrder()),
    );
}

/** Dòng BOM của sản phẩm và mọi sản phẩm con lồng trong nó. `parentCode` là mã sản phẩm sở hữu
 * dòng; `status` là loại item (FG là sản phẩm con). */
export function findBomTree(
  tx: DbTransaction,
  productIds: string[],
): Promise<TraceStepRow[]> {
  return (
    tx
      .select({
        id: bomLines.id,
        step: toStep(TraceStep.BOM),
        code: items.code,
        status: asText(items.type),
        dueDate: NO_TEXT,
        quantity: asNumber(bomLines.quantity),
        parentCode: productItems.code,
        note: items.name,
      })
      .from(bomLines)
      .innerJoin(productItems, eq(productItems.id, bomLines.productId))
      .innerJoin(items, eq(items.id, bomLines.itemId))
      .where(
        and(
          sql`${bomLines.productId} in ${productTreeIdsQuery(productIds)}`,
          isNull(bomLines.deletedAt),
        ),
      )
      // Dòng của chính sản phẩm được tra đứng trước để không bị `BOM_TREE_LIMIT` cắt mất.
      .orderBy(
        desc(inArray(bomLines.productId, productIds)),
        asc(productItems.code),
        asc(bomLines.createdAt),
      )
      .limit(BOM_TREE_LIMIT)
  );
}

/** Công đoạn của sản phẩm và mọi sản phẩm con lồng trong nó; `parentCode` là mã sản phẩm. */
export function findBomOperations(
  tx: DbTransaction,
  productIds: string[],
): Promise<TraceStepRow[]> {
  return tx
    .select({
      id: productOperations.id,
      step: toStep(TraceStep.OPERATION),
      code: operations.code,
      status: NO_TEXT,
      dueDate: NO_TEXT,
      quantity: NO_NUMBER,
      parentCode: productItems.code,
      note: operations.name,
    })
    .from(productOperations)
    .innerJoin(productItems, eq(productItems.id, productOperations.productId))
    .innerJoin(operations, eq(operations.id, productOperations.operationId))
    .where(
      and(
        sql`${productOperations.productId} in ${productTreeIdsQuery(productIds)}`,
        isNull(operations.deletedAt),
        isNull(productOperations.deletedAt),
      ),
    )
    .orderBy(
      desc(inArray(productOperations.productId, productIds)),
      asc(productItems.code),
      asc(productOperations.sortOrder),
      asc(productOperations.createdAt),
    )
    .limit(BOM_TREE_LIMIT);
}
