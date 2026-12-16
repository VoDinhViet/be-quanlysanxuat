import { and, asc, eq, getTableColumns, inArray, isNull } from 'drizzle-orm';

import { roundDecimal } from '../../common/utils/decimal.js';
import { groupBy } from '../../common/utils/array.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  bomItems,
  bomOperations,
  boms,
  BomType,
  items,
  ItemSelect,
  operations,
  OperationType,
  productionJobBomItems,
  ProductionJobBomItemType,
  productionJobIssues,
  productionJobItems,
  productionJobOperations,
  productionJobs,
  ProductionJobSelect,
  productionJobUnits,
  routingOperations,
  units,
  UnitSelect,
} from '../../database/schemas/index.js';

type SnapshotJob = Pick<ProductionJobSelect, 'id' | 'itemId' | 'quantity'>;

type JobPlanBomItem = typeof productionJobBomItems.$inferInsert & {
  id: string;
};

export type JobPlanOperation = {
  id: string;
  productionJobBomItemId: string;
  operationId: string;
  code: string;
  name: string;
  type: OperationType;
  sortOrder: number;
  note: string | null;
};

export type JobPlanIssue = {
  item: ItemSelect;
  unit: UnitSelect;
  requiredQty: number;
};

export type JobPlan = {
  bomItems: JobPlanBomItem[];
  operations: JobPlanOperation[];
  issues: JobPlanIssue[];
};

type BaseBomItem = typeof bomItems.$inferSelect & { item: ItemSelect | null };

/**
 * Kế hoạch của Job tính từ master data hiện tại × SL Job, chỉ trên bộ nhớ: cây BOM đã nổ cấp,
 * công đoạn as-used, nhu cầu vật tư gộp. Không ghi DB; `createJobSnapshot` ghi đúng kết quả này
 * khi tạo Job hoặc tải lại snapshot, `NcrsService.getNcrOperations` dùng để xem trước.
 */
export async function buildJobPlan(
  db: Database | DbTransaction,
  job: SnapshotJob,
): Promise<JobPlan> {
  const [bom] = await db
    .select({ id: boms.id })
    .from(boms)
    .where(eq(boms.itemId, job.itemId))
    .limit(1);

  if (!bom) {
    return { bomItems: [], operations: [], issues: [] };
  }

  const baseBomItems: BaseBomItem[] = await db
    .select({ ...getTableColumns(bomItems), item: getTableColumns(items) })
    .from(bomItems)
    .leftJoin(items, eq(items.id, bomItems.itemId))
    .where(and(eq(bomItems.bomId, bom.id), isNull(bomItems.deletedAt)))
    .orderBy(asc(bomItems.level), asc(bomItems.sortOrder));

  const { planBomItems, jobBomItemIdByBaseId } = await buildPlanBomItems(
    db,
    job,
    bom.id,
    baseBomItems,
  );
  const planOperations = await buildPlanOperations(
    db,
    bom.id,
    jobBomItemIdByBaseId,
  );
  const planIssues = await buildPlanIssues(db, baseBomItems, planBomItems);

  return {
    bomItems: planBomItems,
    operations: planOperations,
    issues: planIssues,
  };
}

/** Job sửa chữa từ NCR: không cấp vật tư mới, chỉ chạy các công đoạn đã chọn cộng công đoạn cuối
 * của node FG để Job vẫn xin OQC được. */
export type ReworkSnapshotOptions = { operationIds: string[] };

function keepReworkOperations(
  plan: JobPlan,
  operationIds: string[],
): JobPlanOperation[] {
  const finalBomItemIds = new Set(
    plan.bomItems
      .filter((bomItem) => bomItem.itemType === ProductionJobBomItemType.FG)
      .map((bomItem) => bomItem.id),
  );
  const finalOperation = plan.operations
    .filter((operation) =>
      finalBomItemIds.has(operation.productionJobBomItemId),
    )
    .sort((a, b) => b.sortOrder - a.sortOrder)[0];

  return plan.operations.filter(
    (operation) =>
      operationIds.includes(operation.operationId) ||
      operation.id === finalOperation?.id,
  );
}

/**
 * Bước kế tiếp của từng công đoạn trong Job; `plan.operations` đã theo thứ tự chạy của từng node.
 *
 * Rules:
 * - Còn bước sau trong cùng node thì lấy bước đó.
 * - Hết bước thì lấy bước đầu của node cha gần nhất có công đoạn.
 * - Node gốc có `parentId` null nhưng vẫn lắp vào thành phẩm nên cấp trên của nó là node `FG`.
 * - Bước cuối của node `FG` không có bước kế tiếp.
 */
function buildSuccessorIdByJobOperationId(
  plan: Pick<JobPlan, 'bomItems' | 'operations'>,
): Map<string, string | null> {
  const bomItemById = new Map(
    plan.bomItems.map((bomItem) => [bomItem.id, bomItem]),
  );
  const fgBomItem = plan.bomItems.find(
    (bomItem) => bomItem.itemType === ProductionJobBomItemType.FG,
  );
  const operationsByBomItemId = groupBy(
    plan.operations,
    (operation) => operation.productionJobBomItemId,
  );

  const findFirstAncestorOperationId = (
    bomItem: JobPlanBomItem,
  ): string | null => {
    const parent = bomItem.parentId
      ? bomItemById.get(bomItem.parentId)
      : fgBomItem;
    if (!parent || parent.id === bomItem.id) {
      return null;
    }

    return (
      operationsByBomItemId.get(parent.id)?.at(0)?.id ??
      findFirstAncestorOperationId(parent)
    );
  };

  return new Map(
    plan.bomItems.flatMap((bomItem) => {
      const ownOperations = operationsByBomItemId.get(bomItem.id) ?? [];

      return ownOperations.map((operation, index) => [
        operation.id,
        ownOperations.at(index + 1)?.id ??
          findFirstAncestorOperationId(bomItem),
      ]);
    }),
  );
}

/**
 * Ghi kế hoạch vào các bảng `production_job_*` và đóng dấu `snapshotLoadedAt`. Gọi trong
 * transaction tạo Job (`createJobs`) hoặc tải lại (`reloadSnapshot`, sau `clearJobSnapshot`).
 */
export async function createJobSnapshot(
  tx: DbTransaction,
  job: SnapshotJob,
  rework?: ReworkSnapshotOptions,
): Promise<void> {
  const fullPlan = await buildJobPlan(tx, job);
  const plan: JobPlan = rework
    ? {
        ...fullPlan,
        operations: keepReworkOperations(fullPlan, rework.operationIds),
        issues: [],
      }
    : fullPlan;

  if (plan.bomItems.length) {
    await tx.insert(productionJobBomItems).values(plan.bomItems);
  }

  if (plan.operations.length) {
    // Tính trên danh sách đã lọc của Job sửa chữa để con trỏ không trỏ vào bước đã bị bỏ.
    const successorIdByJobOperationId = buildSuccessorIdByJobOperationId(plan);

    await tx.insert(productionJobOperations).values(
      plan.operations.map((operation) => ({
        id: operation.id,
        productionJobId: job.id,
        productionJobBomItemId: operation.productionJobBomItemId,
        operationId: operation.operationId,
        code: operation.code,
        name: operation.name,
        type: operation.type,
        sortOrder: operation.sortOrder,
        successorId: successorIdByJobOperationId.get(operation.id) ?? null,
        note: operation.note,
      })),
    );
  }

  await snapshotJobIssues(tx, job, plan.issues);

  await tx
    .update(productionJobs)
    .set({ snapshotLoadedAt: new Date(), snapshotEditedAt: null })
    .where(eq(productionJobs.id, job.id));
}

/** Xoá snapshot của Job trước khi chụp lại — chỉ an toàn khi Job còn `PENDING` (chưa có báo cáo,
 * phiếu lãnh nào tham chiếu). Công đoạn xoá trước vì FK sang node BOM của Job. */
export async function clearJobSnapshot(
  tx: DbTransaction,
  jobId: string,
): Promise<void> {
  await tx
    .delete(productionJobOperations)
    .where(eq(productionJobOperations.productionJobId, jobId));
  await tx
    .delete(productionJobIssues)
    .where(eq(productionJobIssues.productionJobId, jobId));
  await tx
    .delete(productionJobBomItems)
    .where(eq(productionJobBomItems.productionJobId, jobId));
}

/**
 * Nhân bản cây `bom_items` sang node của Job, nổ cấp `plannedQuantity` (cha trước con nhờ
 * `orderBy level`). Cấp 0 không phải một node `bom_items` nên thành một node `FG` riêng đứng cuối
 * cây, chỉ khi Cấp 0 có công đoạn. Map nguồn → id node Job khoá theo `bom_items.id`, riêng node FG
 * khoá theo `bomId` để gắn công đoạn Cấp 0.
 */
async function buildPlanBomItems(
  db: Database | DbTransaction,
  job: SnapshotJob,
  bomId: string,
  baseBomItems: BaseBomItem[],
): Promise<{
  planBomItems: JobPlanBomItem[];
  jobBomItemIdByBaseId: Map<string, string>;
}> {
  const jobBomItemIdByBaseId = new Map<string, string>();
  const plannedQtyByBaseId = new Map<string, number>();
  const planBomItems: JobPlanBomItem[] = [];

  for (const baseBomItem of baseBomItems) {
    const jobBomItemId = crypto.randomUUID();
    jobBomItemIdByBaseId.set(baseBomItem.id, jobBomItemId);

    const parentPlannedQty = baseBomItem.parentId
      ? plannedQtyByBaseId.get(baseBomItem.parentId)
      : job.quantity;
    if (parentPlannedQty === undefined) {
      throw new Error(
        `BOM item ${baseBomItem.id} đứng trước node cha ${baseBomItem.parentId} khi nổ cấp`,
      );
    }
    const plannedQuantity = parentPlannedQty * baseBomItem.quantity;
    plannedQtyByBaseId.set(baseBomItem.id, plannedQuantity);

    planBomItems.push({
      id: jobBomItemId,
      productionJobId: job.id,
      parentId:
        (baseBomItem.parentId &&
          jobBomItemIdByBaseId.get(baseBomItem.parentId)) ??
        null,
      itemType:
        baseBomItem.type === BomType.SUPPLY
          ? ProductionJobBomItemType.SUPPLY
          : ProductionJobBomItemType.COMPONENT,
      code: (baseBomItem.item?.code ?? baseBomItem.code)!,
      name: (baseBomItem.item?.name ?? baseBomItem.name)!,
      revision: baseBomItem.item?.revision ?? null,
      quantity: baseBomItem.quantity,
      plannedQuantity,
      sortOrder: baseBomItem.sortOrder,
      level: baseBomItem.level,
      itemId: baseBomItem.itemId,
      imageFileId:
        baseBomItem.item?.imageFileId ?? baseBomItem.imageFileId ?? null,
    });
  }

  const [fgStep] = await db
    .select({ id: routingOperations.id })
    .from(routingOperations)
    .where(
      and(
        eq(routingOperations.bomId, bomId),
        isNull(routingOperations.deletedAt),
      ),
    )
    .limit(1);

  if (fgStep) {
    const [fgItem] = await db
      .select()
      .from(items)
      .where(eq(items.id, job.itemId))
      .limit(1);
    const fgNodeId = crypto.randomUUID();
    jobBomItemIdByBaseId.set(bomId, fgNodeId);
    planBomItems.push({
      id: fgNodeId,
      productionJobId: job.id,
      parentId: null,
      itemType: ProductionJobBomItemType.FG,
      code: fgItem.code,
      name: fgItem.name,
      revision: fgItem.revision,
      quantity: 1,
      plannedQuantity: job.quantity,
      sortOrder:
        Math.max(-1, ...baseBomItems.map((node) => node.sortOrder)) + 1,
      level: 0,
      itemId: job.itemId,
      imageFileId: fgItem.imageFileId,
    });
  }

  return { planBomItems, jobBomItemIdByBaseId };
}

/**
 * Công đoạn as-used của mọi node: `bom_operations` (node COMPONENT) và `routing_operations`
 * (Cấp 0). Node SUPPLY không có công đoạn (chặn lúc ghi `bom_operations`, `E063`).
 */
async function buildPlanOperations(
  db: Database | DbTransaction,
  bomId: string,
  jobBomItemIdByBaseId: Map<string, string>,
): Promise<JobPlanOperation[]> {
  const baseBomItemIds = [...jobBomItemIdByBaseId.keys()].filter(
    (id) => id !== bomId,
  );

  const nodeSteps = baseBomItemIds.length
    ? await db
        .select({
          ...getTableColumns(bomOperations),
          operation: getTableColumns(operations),
        })
        .from(bomOperations)
        .innerJoin(operations, eq(operations.id, bomOperations.operationId))
        .where(
          and(
            inArray(bomOperations.bomItemId, baseBomItemIds),
            isNull(bomOperations.deletedAt),
          ),
        )
        .orderBy(asc(bomOperations.sortOrder), asc(bomOperations.createdAt))
    : [];
  const fgSteps = await db
    .select({
      ...getTableColumns(routingOperations),
      operation: getTableColumns(operations),
    })
    .from(routingOperations)
    .innerJoin(operations, eq(operations.id, routingOperations.operationId))
    .where(
      and(
        eq(routingOperations.bomId, bomId),
        isNull(routingOperations.deletedAt),
      ),
    )
    .orderBy(
      asc(routingOperations.sortOrder),
      asc(routingOperations.createdAt),
    );

  return [
    ...nodeSteps.map((step) => ({
      id: crypto.randomUUID(),
      productionJobBomItemId: jobBomItemIdByBaseId.get(step.bomItemId)!,
      operationId: step.operationId,
      code: step.operation.code,
      name: step.operation.name,
      type: step.type,
      sortOrder: step.sortOrder,
      note: step.note,
    })),
    ...fgSteps.map((step) => ({
      id: crypto.randomUUID(),
      productionJobBomItemId: jobBomItemIdByBaseId.get(bomId)!,
      operationId: step.operationId,
      code: step.operation.code,
      name: step.operation.name,
      type: step.type,
      sortOrder: step.sortOrder,
      note: step.note,
    })),
  ];
}

/**
 * Nhu cầu vật tư đã nổ cấp: Σ `plannedQuantity` các node SUPPLY theo `itemId` (không làm tròn từng
 * node), chỉ làm tròn scale 6 một lần ở tổng — khớp cột numeric và gọt rác dấu phẩy động; bỏ dòng
 * tròn về 0 (`production_job_issues.required_qty` có CHECK `> 0`).
 */
async function buildPlanIssues(
  db: Database | DbTransaction,
  baseBomItems: BaseBomItem[],
  planBomItems: JobPlanBomItem[],
): Promise<JobPlanIssue[]> {
  const itemById = new Map(
    baseBomItems.flatMap((node) =>
      node.item ? [[node.item.id, node.item]] : [],
    ),
  );
  const requiredQtyByItemId = new Map<string, number>();
  for (const node of planBomItems) {
    if (node.itemType !== ProductionJobBomItemType.SUPPLY || !node.itemId) {
      continue;
    }
    requiredQtyByItemId.set(
      node.itemId,
      (requiredQtyByItemId.get(node.itemId) ?? 0) + node.plannedQuantity,
    );
  }

  const unitIds = [
    ...new Set(
      [...requiredQtyByItemId.keys()].map((id) => itemById.get(id)!.unitId),
    ),
  ];
  if (!unitIds.length) {
    return [];
  }
  const unitRows = await db
    .select()
    .from(units)
    .where(inArray(units.id, unitIds));
  const unitById = new Map(unitRows.map((unit) => [unit.id, unit]));

  return [...requiredQtyByItemId]
    .map(([itemId, requiredQty]) => {
      const item = itemById.get(itemId)!;
      return {
        item,
        unit: unitById.get(item.unitId)!,
        requiredQty: roundDecimal(requiredQty, 6),
      };
    })
    .filter((issue) => issue.requiredQty > 0)
    .sort((a, b) => a.item.code.localeCompare(b.item.code));
}

/** Ghi nhu cầu vật tư, get-or-create hai bảng chiều `production_job_items`/`_units`. */
async function snapshotJobIssues(
  tx: DbTransaction,
  job: SnapshotJob,
  issues: JobPlanIssue[],
): Promise<void> {
  if (!issues.length) {
    return;
  }

  const jobItemIdByKey = await getOrCreateJobItemIds(tx, issues);
  const jobUnitIdByKey = await getOrCreateJobUnitIds(tx, issues);

  await tx.insert(productionJobIssues).values(
    issues.map((issue) => ({
      productionJobId: job.id,
      itemId: issue.item.id,
      productionJobItemId: jobItemIdByKey.get(
        dimensionKey(issue.item.id, issue.item.code, issue.item.name),
      )!,
      productionJobUnitId: jobUnitIdByKey.get(
        dimensionKey(issue.unit.id, issue.unit.code, issue.unit.name),
      )!,
      imageFileId: issue.item.imageFileId,
      unitQty: issue.requiredQty / job.quantity,
      requiredQty: issue.requiredQty,
    })),
  );
}

/**
 * Get-or-create `production_job_items`, trả map `dimensionKey → id`. `ON CONFLICT DO NOTHING`
 * không `RETURNING` dòng đã có, nên luôn `SELECT` lại theo `itemId` (cột dẫn đầu của unique) rồi
 * ghép bộ ba trong bộ nhớ — không cần join lại `items` sống, `supplyDemandRows` đã mang đúng
 * code/name tại thời điểm đọc trong cùng `tx`. `SELECT` lại thấy đủ dòng phụ thuộc READ COMMITTED
 * (mặc định Postgres, không đổi isolation).
 */
export async function getOrCreateJobItemIds(
  tx: DbTransaction,
  supplyDemandRows: { item: Pick<ItemSelect, 'id' | 'code' | 'name'> }[],
): Promise<Map<string, string>> {
  const rowsToInsert = [
    ...new Map(
      supplyDemandRows.map((row) => [
        dimensionKey(row.item.id, row.item.code, row.item.name),
        { itemId: row.item.id, code: row.item.code, name: row.item.name },
      ]),
    ).values(),
  ].sort((a, b) => (a.itemId < b.itemId ? -1 : 1));

  await tx
    .insert(productionJobItems)
    .values(rowsToInsert)
    .onConflictDoNothing({
      target: [
        productionJobItems.itemId,
        productionJobItems.code,
        productionJobItems.name,
      ],
    });

  const jobItems = await tx
    .select({
      id: productionJobItems.id,
      itemId: productionJobItems.itemId,
      code: productionJobItems.code,
      name: productionJobItems.name,
    })
    .from(productionJobItems)
    .where(
      inArray(
        productionJobItems.itemId,
        rowsToInsert.map((row) => row.itemId),
      ),
    );

  return new Map(
    jobItems.map((row) => [
      dimensionKey(row.itemId, row.code, row.name),
      row.id,
    ]),
  );
}

/** Song sinh của `getOrCreateJobItemIds` cho `production_job_units` — cùng lý lẽ `DO NOTHING` +
 * đọc lại, cùng ràng buộc READ COMMITTED. */
export async function getOrCreateJobUnitIds(
  tx: DbTransaction,
  supplyDemandRows: { unit: Pick<UnitSelect, 'id' | 'code' | 'name'> }[],
): Promise<Map<string, string>> {
  const rowsToInsert = [
    ...new Map(
      supplyDemandRows.map((row) => [
        dimensionKey(row.unit.id, row.unit.code, row.unit.name),
        { unitId: row.unit.id, code: row.unit.code, name: row.unit.name },
      ]),
    ).values(),
  ].sort((a, b) => (a.unitId < b.unitId ? -1 : 1));

  await tx
    .insert(productionJobUnits)
    .values(rowsToInsert)
    .onConflictDoNothing({
      target: [
        productionJobUnits.unitId,
        productionJobUnits.code,
        productionJobUnits.name,
      ],
    });

  const jobUnits = await tx
    .select({
      id: productionJobUnits.id,
      unitId: productionJobUnits.unitId,
      code: productionJobUnits.code,
      name: productionJobUnits.name,
    })
    .from(productionJobUnits)
    .where(
      inArray(
        productionJobUnits.unitId,
        rowsToInsert.map((row) => row.unitId),
      ),
    );

  return new Map(
    jobUnits.map((row) => [
      dimensionKey(row.unitId, row.code, row.name),
      row.id,
    ]),
  );
}

/** Khoá bộ ba của hai bảng chiều — `JSON.stringify` một tuple, tránh tự bịa dấu phân cách:
 * `code`/`name` là text tự do, một delimiter tự chọn luôn có rủi ro trùng lặp giả. */
export function dimensionKey(id: string, code: string, name: string): string {
  return JSON.stringify([id, code, name]);
}
