import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { HttpStatus } from '@nestjs/common';

import { ErrorCode } from '../../constants/error-code.constant.js';
import type { DbTransaction } from '../../database/database.type.js';
import {
  items,
  ItemType,
  productionJobBomItems,
  ProductionJobBomItemType,
  productionJobIssues,
  ProductionJobLogAction,
  productionJobLogs,
  productionJobs,
  SuppliedByParty,
  units,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  dimensionKey,
  getOrCreateJobItemIds,
  getOrCreateJobUnitIds,
} from './production-job-snapshot.query.js';
import { plannedSupplyQuantity } from '../../common/utils/supply-quantity.js';

export async function addJobIssues(
  tx: DbTransaction,
  params: {
    jobId: string;
    lines: { itemId: string; requiredQty: number }[];
    userId: string;
  },
): Promise<void> {
  const itemIds = params.lines.map((line) => line.itemId);
  if (new Set(itemIds).size !== itemIds.length) {
    throw new AppException(ErrorCode.E281, HttpStatus.CONFLICT);
  }

  const foundItems = await tx
    .select()
    .from(items)
    .where(and(inArray(items.id, itemIds), isNull(items.deletedAt)));
  if (foundItems.length !== itemIds.length) {
    throw new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND);
  }
  if (foundItems.some((item) => item.type !== ItemType.SUPPLY)) {
    throw new AppException(ErrorCode.E283, HttpStatus.BAD_REQUEST);
  }

  const existing = await tx
    .select({ id: productionJobIssues.id })
    .from(productionJobIssues)
    .where(
      and(
        eq(productionJobIssues.productionJobId, params.jobId),
        inArray(productionJobIssues.itemId, itemIds),
      ),
    );
  if (existing.length) {
    throw new AppException(ErrorCode.E281, HttpStatus.CONFLICT);
  }

  const unitRows = await tx
    .select()
    .from(units)
    .where(inArray(units.id, [...new Set(foundItems.map((i) => i.unitId))]));
  const unitById = new Map(unitRows.map((unit) => [unit.id, unit]));
  const itemById = new Map(foundItems.map((item) => [item.id, item]));

  const jobItemIdByKey = await getOrCreateJobItemIds(
    tx,
    foundItems.map((item) => ({ item })),
  );
  const jobUnitIdByKey = await getOrCreateJobUnitIds(
    tx,
    unitRows.map((unit) => ({ unit })),
  );

  await tx.insert(productionJobIssues).values(
    params.lines.map((line) => {
      const item = itemById.get(line.itemId)!;
      const unit = unitById.get(item.unitId)!;

      return {
        productionJobId: params.jobId,
        itemId: item.id,
        productionJobItemId: jobItemIdByKey.get(
          dimensionKey(item.id, item.code, item.name),
        )!,
        productionJobUnitId: jobUnitIdByKey.get(
          dimensionKey(unit.id, unit.code, unit.name),
        )!,
        imageFileId: item.imageFileId,
        unitQty: null,
        requiredQty: line.requiredQty,
      };
    }),
  );

  await markEdited(
    tx,
    params.jobId,
    params.userId,
    `Thêm ${params.lines.length} vật tư: ${params.lines
      .map(
        (line) => `${itemById.get(line.itemId)!.code} (SL ${line.requiredQty})`,
      )
      .join(', ')}`,
  );
}

export async function updateJobIssue(
  tx: DbTransaction,
  params: {
    jobId: string;
    issueId: string;
    requiredQty: number;
    userId: string;
  },
): Promise<void> {
  const issue = await findJobIssue(tx, params.jobId, params.issueId);

  await tx
    .update(productionJobIssues)
    .set({ requiredQty: params.requiredQty })
    .where(eq(productionJobIssues.id, issue.id));

  await markEdited(
    tx,
    params.jobId,
    params.userId,
    `Sửa vật tư ${issue.code}: SL ${issue.requiredQty} → ${params.requiredQty}`,
  );
}

export async function removeJobIssue(
  tx: DbTransaction,
  params: { jobId: string; issueId: string; userId: string },
): Promise<void> {
  const issue = await findJobIssue(tx, params.jobId, params.issueId);

  await tx
    .delete(productionJobIssues)
    .where(eq(productionJobIssues.id, issue.id));

  await markEdited(
    tx,
    params.jobId,
    params.userId,
    `Xoá vật tư ${issue.code} (SL ${issue.requiredQty})`,
  );
}

const suppliedByLabels: Record<SuppliedByParty, string> = {
  [SuppliedByParty.PURCHASED]: 'Hàng công ty',
  [SuppliedByParty.PARTNER]: 'Khách cấp',
};

export async function updateJobNodeSuppliedBy(
  tx: DbTransaction,
  params: {
    job: { id: string; quantity: number; ngPercent: number };
    nodeId: string;
    suppliedBy: SuppliedByParty;
    userId: string;
  },
): Promise<void> {
  const [node] = await tx
    .select({
      parentId: productionJobBomItems.parentId,
      itemId: productionJobBomItems.itemId,
      code: productionJobBomItems.code,
      quantity: productionJobBomItems.quantity,
      plannedQuantity: productionJobBomItems.plannedQuantity,
      suppliedBy: productionJobBomItems.suppliedBy,
      unitType: units.type,
    })
    .from(productionJobBomItems)
    .innerJoin(items, eq(items.id, productionJobBomItems.itemId))
    .innerJoin(units, eq(units.id, items.unitId))
    .where(
      and(
        eq(productionJobBomItems.id, params.nodeId),
        eq(productionJobBomItems.productionJobId, params.job.id),
        eq(productionJobBomItems.itemType, ProductionJobBomItemType.SUPPLY),
      ),
    );
  if (!node) {
    throw new AppException(ErrorCode.E283, HttpStatus.BAD_REQUEST);
  }
  const currentSuppliedBy = node.suppliedBy ?? SuppliedByParty.PURCHASED;
  if (currentSuppliedBy === params.suppliedBy) {
    return;
  }

  const [parent] = node.parentId
    ? await tx
        .select({ plannedQuantity: productionJobBomItems.plannedQuantity })
        .from(productionJobBomItems)
        .where(eq(productionJobBomItems.id, node.parentId))
    : [];
  const plannedQuantity = plannedSupplyQuantity(
    (parent?.plannedQuantity ?? params.job.quantity) * node.quantity,
    params.job.ngPercent,
    params.suppliedBy,
    node.unitType,
  );

  await tx
    .update(productionJobBomItems)
    .set({ suppliedBy: params.suppliedBy, plannedQuantity })
    .where(eq(productionJobBomItems.id, params.nodeId));
  await tx
    .update(productionJobIssues)
    .set({
      requiredQty: sql`greatest(round(${productionJobIssues.requiredQty} + ${plannedQuantity - node.plannedQuantity}, 6), 0.000001)`,
    })
    .where(
      and(
        eq(productionJobIssues.productionJobId, params.job.id),
        eq(productionJobIssues.itemId, node.itemId!),
      ),
    );

  await markEdited(
    tx,
    params.job.id,
    params.userId,
    `Đổi nguồn vật tư ${node.code}: ${suppliedByLabels[currentSuppliedBy]} → ${suppliedByLabels[params.suppliedBy]} (SL ${node.plannedQuantity} → ${plannedQuantity})`,
  );
}

async function findJobIssue(
  tx: DbTransaction,
  jobId: string,
  issueId: string,
): Promise<{ id: string; code: string; requiredQty: number }> {
  const issue = await tx.query.productionJobIssues.findFirst({
    columns: { id: true, requiredQty: true },
    with: { jobItem: { columns: { code: true } } },
    where: { id: issueId, productionJobId: jobId },
  });
  if (!issue) {
    throw new AppException(ErrorCode.E282, HttpStatus.NOT_FOUND);
  }

  return {
    id: issue.id,
    code: issue.jobItem.code,
    requiredQty: issue.requiredQty,
  };
}

async function markEdited(
  tx: DbTransaction,
  jobId: string,
  userId: string,
  content: string,
): Promise<void> {
  await tx
    .update(productionJobs)
    .set({ snapshotEditedAt: new Date() })
    .where(eq(productionJobs.id, jobId));

  await tx.insert(productionJobLogs).values({
    productionJobId: jobId,
    action: ProductionJobLogAction.ITEMS_EDITED,
    content,
    performedBy: userId,
  });
}
