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

type LineOwner = {
  nodeId: string | null;
  plannedQuantity: number;
  level: number;
  jobOperationIdByProductOperationId: Map<string, string>;
};

export type ReworkSnapshotOptions = { operationIds: string[] };

export type RemakeSnapshotOptions = { ngProductOperationId: string };

export type SnapshotOptions = ReworkSnapshotOptions | RemakeSnapshotOptions;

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

function buildPlanNodes(
  job: SnapshotJob,
  structure: ProductStructure,
): Pick<JobPlan, 'bomItems' | 'operations'> {
  const bomItems: JobPlanBomItem[] = [];
  const planOperations: JobPlanOperation[] = [];
  const assemblyOrderById = new Map<string, number>();
  const markAssembled = (nodeId: string) =>
    assemblyOrderById.set(nodeId, assemblyOrderById.size);
  const operationSortOrderById = new Map(
    [...structure.operationsByProductId.values()]
      .flat()
      .map((operation) => [operation.id, operation.sortOrder]),
  );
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

function keepRemakeOperations(
  plan: Pick<JobPlan, 'bomItems' | 'operations'>,
  ngProductOperationId: string,
): Pick<JobPlan, 'bomItems' | 'operations'> {
  const finishedGoodNode = plan.bomItems.find(
    (bomItem) => bomItem.itemType === ProductionJobBomItemType.FG,
  );
  const lastSteps = plan.operations.filter(
    (operation) => operation.productionJobBomItemId === finishedGoodNode?.id,
  );
  const ngIndex = lastSteps.findIndex(
    (operation) => operation.productOperationId === ngProductOperationId,
  );
  if (ngIndex < 0) {
    throw new AppException(ErrorCode.E382, HttpStatus.BAD_REQUEST);
  }

  const droppedOperationIds = new Set(
    lastSteps.slice(ngIndex + 1).map(({ id }) => id),
  );
  const keptNodeIds = new Set<string>();
  for (const bomItem of plan.bomItems) {
    const isParentKept = !bomItem.parentId || keptNodeIds.has(bomItem.parentId);
    const isAssembledLast =
      bomItem.id !== finishedGoodNode?.id &&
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

function keepReworkOperations(
  plan: Pick<JobPlan, 'bomItems' | 'operations'>,
  operationIds: string[],
): JobPlanOperation[] {
  const finishedGoodBomItemIds = new Set(
    plan.bomItems
      .filter((bomItem) => bomItem.itemType === ProductionJobBomItemType.FG)
      .map((bomItem) => bomItem.id),
  );
  const lastStep = plan.operations
    .filter((operation) =>
      finishedGoodBomItemIds.has(operation.productionJobBomItemId),
    )
    .sort((a, b) => b.sortOrder - a.sortOrder)[0];

  return plan.operations.filter(
    (operation) =>
      operationIds.includes(operation.operationId) ||
      operation.id === lastStep?.id,
  );
}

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

export async function createJobSnapshot(
  tx: DbTransaction,
  job: SnapshotJob,
  options?: SnapshotOptions,
): Promise<void> {
  const plan = await buildJobPlan(tx, job, options);

  if (plan.bomItems.length) {
    await tx.insert(productionJobBomItems).values(
      plan.bomItems.map(({ normQuantity: _, ...bomItem }) => ({
        ...bomItem,
        productionJobOperationId: null,
      })),
    );
  }

  if (plan.operations.length) {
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

export function dimensionKey(id: string, code: string, name: string): string {
  return JSON.stringify([id, code, name]);
}
