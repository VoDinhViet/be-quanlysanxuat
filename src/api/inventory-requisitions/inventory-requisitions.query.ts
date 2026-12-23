import { and, eq, inArray, ne, notInArray, or, sql } from 'drizzle-orm';

import { unaccentILike } from '../../common/utils/search.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  departments,
  inventoryBalances,
  InventoryRequisitionStatus,
  inventoryRequisitionItems,
  inventoryRequisitions,
  InventoryRequisitionType,
  orders,
  productionJobIssues,
  productionJobs,
  ProductionJobStatus,
  productionOrders,
  users,
} from '../../database/schemas/index.js';

const HOLDING_STATUS = InventoryRequisitionStatus.APPROVED;

export function reservedQuantitySubquery(db: Database) {
  return db
    .select({
      itemId: inventoryRequisitionItems.itemId,
      reservedQuantity: sql<number>`sum(${inventoryRequisitionItems.quantity})`
        .mapWith(Number)
        .as('requisition_held_quantity'),
    })
    .from(inventoryRequisitionItems)
    .innerJoin(
      inventoryRequisitions,
      eq(inventoryRequisitions.id, inventoryRequisitionItems.requisitionId),
    )
    .where(eq(inventoryRequisitions.status, HOLDING_STATUS))
    .groupBy(inventoryRequisitionItems.itemId)
    .as('reserved_quantity_by_item');
}

export function requisitionHeldQuantityByItemSubquery(db: Database) {
  return db
    .select({
      itemId: inventoryRequisitionItems.itemId,
      heldQuantity: sql<number>`sum(${inventoryRequisitionItems.quantity})`
        .mapWith(Number)
        .as('requisition_held_quantity_by_item'),
      heldForJobsQuantity:
        sql<number>`sum(${inventoryRequisitionItems.quantity}) filter (where ${inventoryRequisitions.productionJobId} is not null and ${productionJobs.status} is distinct from ${ProductionJobStatus.COMPLETED})`
          .mapWith(Number)
          .as('requisition_held_for_jobs_quantity_by_item'),
    })
    .from(inventoryRequisitionItems)
    .innerJoin(
      inventoryRequisitions,
      eq(inventoryRequisitions.id, inventoryRequisitionItems.requisitionId),
    )
    .leftJoin(
      productionJobs,
      eq(productionJobs.id, inventoryRequisitions.productionJobId),
    )
    .where(eq(inventoryRequisitions.status, HOLDING_STATUS))
    .groupBy(inventoryRequisitionItems.itemId)
    .as('requisition_held_by_item');
}

export async function getReservedQuantities(
  db: Database | DbTransaction,
  params: {
    itemIds: string[];
  },
): Promise<Map<string, number>> {
  if (!params.itemIds.length) {
    return new Map();
  }

  const rows = await db
    .select({
      itemId: inventoryRequisitionItems.itemId,
      reservedQuantity:
        sql<number>`sum(${inventoryRequisitionItems.quantity})`.mapWith(Number),
    })
    .from(inventoryRequisitionItems)
    .innerJoin(
      inventoryRequisitions,
      eq(inventoryRequisitions.id, inventoryRequisitionItems.requisitionId),
    )
    .where(
      and(
        eq(inventoryRequisitions.status, HOLDING_STATUS),
        inArray(inventoryRequisitionItems.itemId, params.itemIds),
      ),
    )
    .groupBy(inventoryRequisitionItems.itemId);

  return new Map(rows.map((row) => [row.itemId, row.reservedQuantity]));
}

export function heldRequisitionLinesSubquery(
  db: Database,
  params: {
    itemId: string;
    keyword?: string;
    departmentId?: string;
    type?: InventoryRequisitionType;
  },
) {
  const poOrReason = sql<
    string | null
  >`case when ${inventoryRequisitions.type} = ${InventoryRequisitionType.PRODUCTION} then ${orders.buyerPoNo} else ${inventoryRequisitions.reason} end`;

  return db
    .select({
      requisitionId: sql<string>`${inventoryRequisitions.id}`.as(
        'requisition_id',
      ),
      code: sql<string>`${inventoryRequisitions.code}`.as('requisition_code'),
      approvedAt: sql<Date | null>`${inventoryRequisitions.approvedAt}`
        .mapWith(inventoryRequisitions.approvedAt)
        .as('approved_at'),
      jobCode: sql<string | null>`${productionJobs.code}`.as('job_code'),
      poOrReason: poOrReason.as('po_or_reason'),
      departmentName: sql<string | null>`${departments.name}`.as(
        'department_name',
      ),
      creatorName: sql<string | null>`${users.fullName}`.as('creator_name'),
      quantity: sql<number>`${inventoryRequisitionItems.quantity}`
        .mapWith(inventoryRequisitionItems.quantity)
        .as('held_quantity'),
      note: sql<
        string | null
      >`coalesce(${inventoryRequisitionItems.note}, ${inventoryRequisitions.note})`.as(
        'held_line_note',
      ),
    })
    .from(inventoryRequisitionItems)
    .innerJoin(
      inventoryRequisitions,
      eq(inventoryRequisitions.id, inventoryRequisitionItems.requisitionId),
    )
    .leftJoin(
      productionJobs,
      eq(productionJobs.id, inventoryRequisitions.productionJobId),
    )
    .leftJoin(
      productionOrders,
      eq(productionOrders.id, inventoryRequisitions.productionOrderId),
    )
    .leftJoin(orders, eq(orders.id, productionOrders.orderId))
    .leftJoin(
      departments,
      eq(departments.id, inventoryRequisitions.departmentId),
    )
    .leftJoin(users, eq(users.id, inventoryRequisitions.createdBy))
    .where(
      and(
        eq(inventoryRequisitions.status, HOLDING_STATUS),
        eq(inventoryRequisitionItems.itemId, params.itemId),
        params.type ? eq(inventoryRequisitions.type, params.type) : undefined,
        params.departmentId
          ? eq(inventoryRequisitions.departmentId, params.departmentId)
          : undefined,
        params.keyword
          ? or(
              unaccentILike(inventoryRequisitions.code, params.keyword),
              unaccentILike(productionJobs.code, params.keyword),
              unaccentILike(orders.buyerPoNo, params.keyword),
              unaccentILike(inventoryRequisitions.reason, params.keyword),
            )
          : undefined,
      ),
    )
    .as('held_requisition_lines');
}

function requisitionQuantityByJobItemSubquery(
  db: Database,
  status: InventoryRequisitionStatus,
  columnAlias: string,
) {
  return db
    .select({
      productionJobId: inventoryRequisitions.productionJobId,
      itemId: inventoryRequisitionItems.itemId,
      quantity: sql<number>`sum(${inventoryRequisitionItems.quantity})`
        .mapWith(Number)
        .as(columnAlias),
    })
    .from(inventoryRequisitionItems)
    .innerJoin(
      inventoryRequisitions,
      eq(inventoryRequisitions.id, inventoryRequisitionItems.requisitionId),
    )
    .where(eq(inventoryRequisitions.status, status))
    .groupBy(
      inventoryRequisitions.productionJobId,
      inventoryRequisitionItems.itemId,
    )
    .as(`${columnAlias}_by_job_item`);
}

export function issuedQuantityByJobItemSubquery(db: Database) {
  return requisitionQuantityByJobItemSubquery(
    db,
    InventoryRequisitionStatus.ISSUED,
    'issued_quantity',
  );
}

export function awaitingIssueQuantityByJobItemSubquery(db: Database) {
  return requisitionQuantityByJobItemSubquery(
    db,
    InventoryRequisitionStatus.APPROVED,
    'awaiting_issue_quantity',
  );
}

async function getRequisitionQuantities(
  db: Database | DbTransaction,
  status: InventoryRequisitionStatus,
  params: { productionJobId: string; itemIds: string[] },
): Promise<Map<string, number>> {
  if (!params.itemIds.length) {
    return new Map();
  }

  const rows = await db
    .select({
      itemId: inventoryRequisitionItems.itemId,
      quantity: sql<number>`sum(${inventoryRequisitionItems.quantity})`.mapWith(
        Number,
      ),
    })
    .from(inventoryRequisitionItems)
    .innerJoin(
      inventoryRequisitions,
      eq(inventoryRequisitions.id, inventoryRequisitionItems.requisitionId),
    )
    .where(
      and(
        eq(inventoryRequisitions.productionJobId, params.productionJobId),
        eq(inventoryRequisitions.status, status),
        inArray(inventoryRequisitionItems.itemId, params.itemIds),
      ),
    )
    .groupBy(inventoryRequisitionItems.itemId);

  return new Map(rows.map((row) => [row.itemId, row.quantity]));
}

export function getIssuedQuantities(
  db: Database | DbTransaction,
  params: { productionJobId: string; itemIds: string[] },
): Promise<Map<string, number>> {
  return getRequisitionQuantities(
    db,
    InventoryRequisitionStatus.ISSUED,
    params,
  );
}

export function getAwaitingIssueQuantities(
  db: Database | DbTransaction,
  params: { productionJobId: string; itemIds: string[] },
): Promise<Map<string, number>> {
  return getRequisitionQuantities(
    db,
    InventoryRequisitionStatus.APPROVED,
    params,
  );
}

export function remainingBomDemandByItemSubquery(
  db: Database,
  excludeJobId?: string,
) {
  const issued = issuedQuantityByJobItemSubquery(db);

  return db
    .select({
      itemId: productionJobIssues.itemId,
      remainingDemand:
        sql<number>`sum(greatest(${productionJobIssues.requiredQty} - coalesce(${issued.quantity}, 0), 0))`
          .mapWith(Number)
          .as('remaining_demand'),
    })
    .from(productionJobIssues)
    .innerJoin(
      productionJobs,
      eq(productionJobs.id, productionJobIssues.productionJobId),
    )
    .leftJoin(
      issued,
      and(
        eq(issued.productionJobId, productionJobIssues.productionJobId),
        eq(issued.itemId, productionJobIssues.itemId),
      ),
    )
    .where(
      and(
        notInArray(productionJobs.status, [
          ProductionJobStatus.PENDING,
          ProductionJobStatus.COMPLETED,
        ]),
        excludeJobId
          ? ne(productionJobIssues.productionJobId, excludeJobId)
          : undefined,
      ),
    )
    .groupBy(productionJobIssues.itemId)
    .as('remaining_bom_demand');
}

export function requisitionStockColumns(
  reserved: ReturnType<typeof reservedQuantitySubquery>,
) {
  const onHandSql = sql<number>`coalesce(${inventoryBalances.quantity}, 0)`;
  const reservedSql = sql<number>`coalesce(${reserved.reservedQuantity}, 0)`;

  return {
    onHand: onHandSql.mapWith(Number),
    reservedQuantity: reservedSql.mapWith(Number),
    issuableQuantity: sql<number>`(${onHandSql}) - (${reservedSql})`.mapWith(
      Number,
    ),
  };
}
