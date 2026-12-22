import { HttpStatus } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import { groupBy } from '../../common/utils/array.js';
import { roundDecimal } from '../../common/utils/decimal.js';
import { plannedSupplyQuantity } from '../../common/utils/supply-quantity.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  items,
  ItemSelect,
  ItemType,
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
  productOperations,
  units,
  UnitSelect,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  ensureNotOnPath,
  loadBomLinesByProductId,
  type StructureLine,
} from '../boms/product-structure.query.js';

type SnapshotJob = Pick<
  ProductionJobSelect,
  'id' | 'itemId' | 'quantity' | 'ngPercent'
>;

/** `normQuantity` là SL theo định mức, chưa cộng NG%; `plannedQuantity` là SL kế hoạch. */
type JobPlanBomItem = typeof productionJobBomItems.$inferInsert & {
  id: string;
  normQuantity: number;
};

export type JobPlanOperation = {
  id: string;
  productionJobBomItemId: string;
  productOperationId: string;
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
  unitQty: number;
};

export type JobPlan = {
  bomItems: JobPlanBomItem[];
  operations: JobPlanOperation[];
  issues: JobPlanIssue[];
};

type ProductOperation = Omit<
  JobPlanOperation,
  'productionJobBomItemId' | 'productOperationId'
> & {
  productId: string;
};

type ProductStructure = {
  linesByProductId: Map<string, StructureLine[]>;
  itemById: Map<string, ItemSelect>;
  unitById: Map<string, UnitSelect>;
  operationsByProductId: Map<string, ProductOperation[]>;
};

/** Node sở hữu các dòng đang bung: `nodeId` null với dòng của chính sản phẩm Job. */
type LineOwner = {
  nodeId: string | null;
  plannedQuantity: number;
  level: number;
  jobOperationIdByProductOperationId: Map<string, string>;
};

/** Job sửa chữa từ NCR: chỉ chạy lại các công đoạn đã chọn, không cấp vật tư mới. */
export type ReworkSnapshotOptions = { operationIds: string[] };

/** Job làm mới cụm từ NCR công đoạn: chạy các bước của cụm tới bước BOM bị NG. */
export type RemakeSnapshotOptions = { ngProductOperationId: string };

export type SnapshotOptions = ReworkSnapshotOptions | RemakeSnapshotOptions;

/**
 * Kế hoạch của Job từ BOM hiện tại × SL Job, chỉ trên bộ nhớ: node (sản phẩm con bung đệ quy),
 * công đoạn và nhu cầu vật tư gộp. `options` cắt bớt kế hoạch cho Job sửa chữa hoặc làm mới cụm.
 * `createJobSnapshot` ghi đúng kết quả này, `NcrsService.getNcrOperations` dùng để xem trước.
 */
export async function buildJobPlan(
  db: Database | DbTransaction,
  job: SnapshotJob,
  options?: SnapshotOptions,
): Promise<JobPlan> {
  const structure = await loadProductStructure(db, job.itemId);
  const fullNodes = buildPlanNodes(job, structure);

  if (options && 'operationIds' in options) {
    return {
      bomItems: fullNodes.bomItems,
      operations: keepReworkOperations(fullNodes, options.operationIds),
      issues: [],
    };
  }

  const nodes = options
    ? keepRemakeOperations(fullNodes, options.ngProductOperationId)
    : fullNodes;

  return { ...nodes, issues: buildPlanIssues(job, structure, nodes.bomItems) };
}

/** Dòng BOM, item và công đoạn của sản phẩm cùng mọi sản phẩm con lồng trong nó. */
async function loadProductStructure(
  db: Database | DbTransaction,
  productId: string,
): Promise<ProductStructure> {
  const linesByProductId = await loadBomLinesByProductId(db, productId);
  const itemIds = new Set([
    productId,
    ...[...linesByProductId.values()].flat().map((line) => line.itemId),
  ]);

  const structureItems = await db
    .select()
    .from(items)
    .where(inArray(items.id, [...itemIds]));
  const structureOperations = await db
    .select({
      id: productOperations.id,
      productId: productOperations.productId,
      operationId: productOperations.operationId,
      code: operations.code,
      name: operations.name,
      type: productOperations.type,
      sortOrder: productOperations.sortOrder,
      note: productOperations.note,
    })
    .from(productOperations)
    .innerJoin(operations, eq(operations.id, productOperations.operationId))
    .where(
      and(
        inArray(productOperations.productId, [...linesByProductId.keys()]),
        isNull(productOperations.deletedAt),
      ),
    )
    .orderBy(
      asc(productOperations.sortOrder),
      asc(productOperations.createdAt),
    );
  const structureUnits = await db
    .select()
    .from(units)
    .where(
      inArray(units.id, [
        ...new Set(structureItems.map((item) => item.unitId)),
      ]),
    );

  return {
    linesByProductId,
    itemById: new Map(structureItems.map((item) => [item.id, item])),
    unitById: new Map(structureUnits.map((unit) => [unit.id, unit])),
    operationsByProductId: groupBy(
      structureOperations,
      (operation) => operation.productId,
    ),
  };
}

/**
 * Bung cấu trúc thành node Job theo chiều sâu, mỗi lần xuất hiện của một dòng là một node mới.
 *
 * Rules:
 * - Dòng sản phẩm con thành node `PRODUCT` mang công đoạn của sản phẩm con, dòng của nó nằm dưới.
 * - Node `FG` chỉ có khi sản phẩm có công đoạn; nó và công đoạn của nó đứng cuối.
 * - `sortOrder` là thứ tự lắp: node con trước node cha, `FG` cuối; anh em theo công đoạn mà dòng
 *   lắp vào rồi theo mã. Các màn công đoạn, thực hiện sản xuất và PDF đọc theo nó.
 * - `plannedQuantity` nhân dồn từ node cha, chưa làm tròn; riêng vật tư mua đã cộng NG% và làm tròn
 *   xuống theo từng node (`buildLineBomItem`), `buildPlanIssues` chỉ cộng lại.
 */
function buildPlanNodes(
  job: SnapshotJob,
  structure: ProductStructure,
): Pick<JobPlan, 'bomItems' | 'operations'> {
  const bomItems: JobPlanBomItem[] = [];
  const planOperations: JobPlanOperation[] = [];
  // `bomItems` giữ cha trước con cho khoá ngoại `parent_id`, nên thứ tự lắp ghi riêng ở đây.
  const assemblyOrderById = new Map<string, number>();
  const markAssembled = (nodeId: string) =>
    assemblyOrderById.set(nodeId, assemblyOrderById.size);
  const operationSortOrderById = new Map(
    [...structure.operationsByProductId.values()]
      .flat()
      .map((operation) => [operation.id, operation.sortOrder]),
  );
  // Dòng cũ chưa gán công đoạn đứng sau cùng trong nhóm anh em.
  const assemblyOperationSortOrder = ({
    productOperationId,
  }: StructureLine): number =>
    (productOperationId
      ? operationSortOrderById.get(productOperationId)
      : undefined) ?? Number.MAX_SAFE_INTEGER;

  const addLines = (path: string[], owner: LineOwner): void => {
    const linesInAssemblyOrder = (
      structure.linesByProductId.get(path.at(-1)!) ?? []
    )
      .map((line) => ({ line, item: structure.itemById.get(line.itemId)! }))
      .toSorted(
        (left, right) =>
          assemblyOperationSortOrder(left.line) -
            assemblyOperationSortOrder(right.line) ||
          left.item.code.localeCompare(right.item.code),
      );

    for (const { line, item } of linesInAssemblyOrder) {
      const bomItem = buildLineBomItem(
        job,
        line,
        item,
        structure.unitById.get(item.unitId)!,
        owner,
      );
      bomItems.push(bomItem);
      if (bomItem.itemType === ProductionJobBomItemType.PRODUCT) {
        ensureNotOnPath(path, line.itemId);
        const subProduct = toNodeOperations(
          bomItem.id,
          structure.operationsByProductId.get(line.itemId),
        );
        planOperations.push(...subProduct.nodeOperations);
        addLines([...path, line.itemId], {
          nodeId: bomItem.id,
          plannedQuantity: bomItem.plannedQuantity,
          level: owner.level + 1,
          jobOperationIdByProductOperationId:
            subProduct.jobOperationIdByProductOperationId,
        });
      }
      markAssembled(bomItem.id);
    }
  };

  const fgNodeId = crypto.randomUUID();
  const finishedProduct = toNodeOperations(
    fgNodeId,
    structure.operationsByProductId.get(job.itemId),
  );
  addLines([job.itemId], {
    nodeId: null,
    plannedQuantity: job.quantity,
    level: 1,
    jobOperationIdByProductOperationId:
      finishedProduct.jobOperationIdByProductOperationId,
  });

  if (finishedProduct.nodeOperations.length) {
    const fgItem = structure.itemById.get(job.itemId)!;
    bomItems.push({
      id: fgNodeId,
      productionJobId: job.id,
      parentId: null,
      itemType: ProductionJobBomItemType.FG,
      code: fgItem.code,
      name: fgItem.name,
      revision: fgItem.revision,
      quantity: 1,
      normQuantity: job.quantity,
      plannedQuantity: job.quantity,
      level: 0,
      itemId: job.itemId,
      imageFileId: fgItem.imageFileId,
    });
    markAssembled(fgNodeId);
    planOperations.push(...finishedProduct.nodeOperations);
  }

  return {
    bomItems: bomItems.map((bomItem) => ({
      ...bomItem,
      sortOrder: assemblyOrderById.get(bomItem.id)!,
    })),
    operations: planOperations,
  };
}

/** Node Job của một dòng BOM. `productionJobOperationId` là công đoạn Job ứng với
 * `productOperationId` của dòng, trên node sở hữu dòng. Chỉ vật tư (`SUPPLY`) cộng NG%; node sản
 * phẩm giữ SL gốc vì nó là trần báo sản lượng. */
function buildLineBomItem(
  job: SnapshotJob,
  line: StructureLine,
  item: ItemSelect,
  unit: UnitSelect,
  owner: LineOwner,
): JobPlanBomItem & { plannedQuantity: number } {
  const itemType =
    line.itemType === ItemType.FG
      ? ProductionJobBomItemType.PRODUCT
      : ProductionJobBomItemType.SUPPLY;
  const normQuantity = owner.plannedQuantity * line.quantity;

  return {
    id: crypto.randomUUID(),
    productionJobId: job.id,
    parentId: owner.nodeId,
    itemType,
    code: item.code,
    name: item.name,
    revision: item.revision,
    quantity: line.quantity,
    normQuantity,
    plannedQuantity:
      itemType === ProductionJobBomItemType.SUPPLY
        ? plannedSupplyQuantity(
            normQuantity,
            job.ngPercent,
            line.suppliedBy,
            unit.type,
          )
        : normQuantity,
    level: owner.level,
    itemId: item.id,
    imageFileId: item.imageFileId,
    suppliedBy: line.suppliedBy,
    productionJobOperationId:
      (line.productOperationId &&
        owner.jobOperationIdByProductOperationId.get(
          line.productOperationId,
        )) ??
      null,
  };
}

/** Công đoạn của sản phẩm chép thành công đoạn Job của node, kèm map id công đoạn sản phẩm → id
 * công đoạn Job để nối dòng BOM vào. */
function toNodeOperations(
  nodeId: string,
  productOperationsOfNode: ProductOperation[] = [],
): {
  nodeOperations: JobPlanOperation[];
  jobOperationIdByProductOperationId: Map<string, string>;
} {
  const nodeOperations = productOperationsOfNode.map(
    ({ productId: _, ...productOperation }) => ({
      ...productOperation,
      id: crypto.randomUUID(),
      productionJobBomItemId: nodeId,
      productOperationId: productOperation.id,
    }),
  );

  return {
    nodeOperations,
    jobOperationIdByProductOperationId: new Map(
      productOperationsOfNode.map((productOperation, index) => [
        productOperation.id,
        nodeOperations[index].id,
      ]),
    ),
  };
}

/**
 * Job làm mới cụm: sản phẩm của Job là cụm, chỉ chạy các bước của node `FG` tới bước NG.
 *
 * Rules:
 * - Node (vật tư, cụm con) gắn vào bước sau bước NG bị bỏ; cụm con còn giữ thì giữ cả cây, vì dùng
 *   cụm dư của Job trước chưa có.
 * - Dòng của cụm chưa gán công đoạn được lắp sau cùng, nên chỉ giữ khi bước NG là bước cuối.
 * - BOM cụm không còn bước NG thì `E382`: NCR chỉ chấp nhận đặc biệt được.
 */
function keepRemakeOperations(
  plan: Pick<JobPlan, 'bomItems' | 'operations'>,
  ngProductOperationId: string,
): Pick<JobPlan, 'bomItems' | 'operations'> {
  const finalNode = plan.bomItems.find(
    (bomItem) => bomItem.itemType === ProductionJobBomItemType.FG,
  );
  const finalOperations = plan.operations.filter(
    (operation) => operation.productionJobBomItemId === finalNode?.id,
  );
  const ngIndex = finalOperations.findIndex(
    (operation) => operation.productOperationId === ngProductOperationId,
  );
  if (ngIndex < 0) {
    throw new AppException(ErrorCode.E382, HttpStatus.BAD_REQUEST);
  }

  const droppedOperationIds = new Set(
    finalOperations.slice(ngIndex + 1).map(({ id }) => id),
  );
  // `bomItems` giữ cha trước con nên một lượt là đủ để biết cha còn hay đã bỏ.
  const keptNodeIds = new Set<string>();
  for (const bomItem of plan.bomItems) {
    const isParentKept = !bomItem.parentId || keptNodeIds.has(bomItem.parentId);
    const isAssembledLast =
      bomItem.id !== finalNode?.id &&
      !bomItem.parentId &&
      !bomItem.productionJobOperationId;
    const isStepDropped = bomItem.productionJobOperationId
      ? droppedOperationIds.has(bomItem.productionJobOperationId)
      : isAssembledLast && droppedOperationIds.size > 0;
    if (isParentKept && !isStepDropped) {
      keptNodeIds.add(bomItem.id);
    }
  }

  return {
    bomItems: plan.bomItems.filter((bomItem) => keptNodeIds.has(bomItem.id)),
    operations: plan.operations.filter(
      (operation) =>
        keptNodeIds.has(operation.productionJobBomItemId) &&
        !droppedOperationIds.has(operation.id),
    ),
  };
}

/** Job sửa chữa: các công đoạn đã chọn cộng công đoạn cuối của node FG để Job vẫn xin OQC được. */
function keepReworkOperations(
  plan: Pick<JobPlan, 'bomItems' | 'operations'>,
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
 * - Hết bước thì lấy công đoạn cha mà node được gắn vào (`productionJobOperationId`), nếu bước đó
 *   còn trong kế hoạch; không thì lấy bước đầu của node cha gần nhất có công đoạn.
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
  const plannedOperationIds = new Set(
    plan.operations.map((operation) => operation.id),
  );

  const findNextAfterNode = (bomItem: JobPlanBomItem): string | null => {
    const linkedOperationId = bomItem.productionJobOperationId;
    if (linkedOperationId && plannedOperationIds.has(linkedOperationId)) {
      return linkedOperationId;
    }

    const parent = bomItem.parentId
      ? bomItemById.get(bomItem.parentId)
      : fgBomItem;
    if (!parent || parent.id === bomItem.id) {
      return null;
    }

    return (
      operationsByBomItemId.get(parent.id)?.at(0)?.id ??
      findNextAfterNode(parent)
    );
  };

  return new Map(
    plan.bomItems.flatMap((bomItem) => {
      const ownOperations = operationsByBomItemId.get(bomItem.id) ?? [];

      return ownOperations.map((operation, index) => [
        operation.id,
        ownOperations.at(index + 1)?.id ?? findNextAfterNode(bomItem),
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
  options?: SnapshotOptions,
): Promise<void> {
  const plan = await buildJobPlan(tx, job, options);

  if (plan.bomItems.length) {
    // Liên kết công đoạn ghi sau, khi công đoạn (vốn trỏ về node) đã có.
    await tx.insert(productionJobBomItems).values(
      plan.bomItems.map(({ normQuantity: _, ...bomItem }) => ({
        ...bomItem,
        productionJobOperationId: null,
      })),
    );
  }

  if (plan.operations.length) {
    // Tính trên danh sách đã lọc của Job sửa chữa / làm mới để con trỏ không trỏ vào bước đã bỏ.
    const successorIdByJobOperationId = buildSuccessorIdByJobOperationId(plan);

    await tx.insert(productionJobOperations).values(
      plan.operations.map((operation) => ({
        id: operation.id,
        productionJobId: job.id,
        productionJobBomItemId: operation.productionJobBomItemId,
        operationId: operation.operationId,
        productOperationId: operation.productOperationId,
        code: operation.code,
        name: operation.name,
        type: operation.type,
        sortOrder: operation.sortOrder,
        successorId: successorIdByJobOperationId.get(operation.id) ?? null,
        note: operation.note,
      })),
    );
    await linkBomItemsToOperations(tx, plan);
  }

  await snapshotJobIssues(tx, job, plan.issues);

  await tx
    .update(productionJobs)
    .set({ snapshotLoadedAt: new Date(), snapshotEditedAt: null })
    .where(eq(productionJobs.id, job.id));
}

/** Ghi `productionJobOperationId` của node; liên kết tới bước mà Job sửa chữa đã bỏ thì để NULL. */
async function linkBomItemsToOperations(
  tx: DbTransaction,
  plan: Pick<JobPlan, 'bomItems' | 'operations'>,
): Promise<void> {
  const plannedOperationIds = new Set(
    plan.operations.map((operation) => operation.id),
  );
  const linkedBomItems = plan.bomItems.filter(
    (bomItem) =>
      bomItem.productionJobOperationId &&
      plannedOperationIds.has(bomItem.productionJobOperationId),
  );
  const bomItemsByOperationId = groupBy(
    linkedBomItems,
    (bomItem) => bomItem.productionJobOperationId!,
  );

  for (const [operationId, bomItems] of bomItemsByOperationId) {
    await tx
      .update(productionJobBomItems)
      .set({ productionJobOperationId: operationId })
      .where(
        inArray(
          productionJobBomItems.id,
          bomItems.map((bomItem) => bomItem.id),
        ),
      );
  }
}

/** Xoá snapshot của Job trước khi chụp lại — chỉ an toàn khi Job còn `PENDING` (chưa có báo cáo,
 * phiếu lãnh nào tham chiếu). */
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
 * Nhu cầu vật tư đã bung: Σ `plannedQuantity` các node SUPPLY theo `itemId`, làm tròn scale 6 một
 * lần ở tổng; bỏ dòng tròn về 0 (`production_job_issues.required_qty` có CHECK `> 0`). `unitQty` là
 * định mức, tính từ SL gốc chưa cộng NG%.
 */
function buildPlanIssues(
  job: SnapshotJob,
  structure: ProductStructure,
  planBomItems: JobPlanBomItem[],
): JobPlanIssue[] {
  const quantitiesByItemId = new Map<
    string,
    { requiredQty: number; normQty: number }
  >();
  for (const bomItem of planBomItems) {
    if (
      bomItem.itemType !== ProductionJobBomItemType.SUPPLY ||
      !bomItem.itemId
    ) {
      continue;
    }
    const quantities = quantitiesByItemId.get(bomItem.itemId) ?? {
      requiredQty: 0,
      normQty: 0,
    };
    quantities.requiredQty += bomItem.plannedQuantity;
    quantities.normQty += bomItem.normQuantity;
    quantitiesByItemId.set(bomItem.itemId, quantities);
  }

  return [...quantitiesByItemId]
    .map(([itemId, { requiredQty, normQty }]) => {
      const item = structure.itemById.get(itemId)!;
      return {
        item,
        unit: structure.unitById.get(item.unitId)!,
        requiredQty: roundDecimal(requiredQty, 6),
        unitQty: normQty / job.quantity,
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
      unitQty: issue.unitQty,
      requiredQty: issue.requiredQty,
    })),
  );
}

/** Get-or-create `production_job_items`, trả map `dimensionKey → id`. `ON CONFLICT DO NOTHING`
 * không trả dòng đã có nên đọc lại theo `itemId`; đọc lại thấy đủ dòng nhờ READ COMMITTED (mặc định
 * Postgres, đừng nâng isolation của `tx`). */
export async function getOrCreateJobItemIds(
  tx: DbTransaction,
  materialNeeds: { item: Pick<ItemSelect, 'id' | 'code' | 'name'> }[],
): Promise<Map<string, string>> {
  const neededJobItems = [
    ...new Map(
      materialNeeds.map((need) => [
        dimensionKey(need.item.id, need.item.code, need.item.name),
        { itemId: need.item.id, code: need.item.code, name: need.item.name },
      ]),
    ).values(),
  ].sort((a, b) => (a.itemId < b.itemId ? -1 : 1));

  await tx
    .insert(productionJobItems)
    .values(neededJobItems)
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
        neededJobItems.map((jobItem) => jobItem.itemId),
      ),
    );

  return new Map(
    jobItems.map((jobItem) => [
      dimensionKey(jobItem.itemId, jobItem.code, jobItem.name),
      jobItem.id,
    ]),
  );
}

/** Như `getOrCreateJobItemIds` (cùng ràng buộc READ COMMITTED), cho `production_job_units`. */
export async function getOrCreateJobUnitIds(
  tx: DbTransaction,
  materialNeeds: { unit: Pick<UnitSelect, 'id' | 'code' | 'name'> }[],
): Promise<Map<string, string>> {
  const neededJobUnits = [
    ...new Map(
      materialNeeds.map((need) => [
        dimensionKey(need.unit.id, need.unit.code, need.unit.name),
        { unitId: need.unit.id, code: need.unit.code, name: need.unit.name },
      ]),
    ).values(),
  ].sort((a, b) => (a.unitId < b.unitId ? -1 : 1));

  await tx
    .insert(productionJobUnits)
    .values(neededJobUnits)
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
        neededJobUnits.map((jobUnit) => jobUnit.unitId),
      ),
    );

  return new Map(
    jobUnits.map((jobUnit) => [
      dimensionKey(jobUnit.unitId, jobUnit.code, jobUnit.name),
      jobUnit.id,
    ]),
  );
}

/** Khoá bộ ba của hai bảng chiều; `JSON.stringify` vì `code`/`name` là text tự do, không có dấu
 * phân cách an toàn. */
export function dimensionKey(id: string, code: string, name: string): string {
  return JSON.stringify([id, code, name]);
}
