import { randomUUID } from 'crypto';
import { writeFileSync } from 'fs';

import postgres from 'postgres';

import { groupBy } from '../../common/utils/array.js';
import { loadEnvFiles } from '../../config/env-files.js';
import { SuppliedByParty } from '../schemas/items/bom-lines.js';
import { ItemStatus, ItemType } from '../schemas/items/items.js';

/**
 * Chuyển BOM dạng cây (`boms`, `bom_items`, `bom_operations`, `routing_operations`) sang BOM phẳng
 * (`bom_lines`, `product_operations`, VĐ05): mỗi Part thành một item thành phẩm có BOM và công
 * đoạn riêng, gắn vào cha bằng một dòng sản phẩm con. Chạy ở bước deploy ngay sau `db:migrate`.
 *
 *   pnpm db:convert-bom --dry-run --report bom-report.json   # chạy hết rồi rollback
 *
 * Rules:
 * - Một transaction, khoá bảng cũ; đã có dữ liệu ở bảng mới thì bỏ qua.
 * - Dòng và công đoạn giữ nguyên `id`; mọi dòng gắn công đoạn đầu của sản phẩm sở hữu nó.
 * - Dòng vật tư nhận PURCHASED.
 * - Part cùng mã và cùng nội dung gộp làm một. Cùng mã khác nội dung, hoặc trùng mã item đang có,
 *   thì thêm hậu tố `~2`, `~3` và liệt kê để đổi tên sau.
 * - Định mức Part không nguyên thì dừng và liệt kê.
 * - So cấu trúc cũ và mới của từng sản phẩm trước khi commit; lệch thì rollback.
 */
loadEnvFiles();

type Sql = postgres.Sql | postgres.TransactionSql;

type LegacyNode = {
  id: string;
  bomId: string;
  parentId: string | null;
  type: 'COMPONENT' | 'SUPPLY';
  itemId: string | null;
  code: string | null;
  name: string | null;
  unitId: string | null;
  imageFileId: string | null;
  quantity: number;
  note: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type LegacyStep = {
  id: string;
  // `boms.id` cho công đoạn Cấp 0, `bom_items.id` cho công đoạn của Part.
  ownerId: string;
  operationId: string;
  type: string;
  sortOrder: number;
  note: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type RootProduct = {
  bomId: string;
  itemId: string;
  code: string;
  unitId: string;
  partnerId: string | null;
};

type LegacyBoms = {
  roots: RootProduct[];
  // Chỉ node đi tới được từ một sản phẩm gốc còn sống, theo thứ tự sản phẩm gốc rồi theo cây.
  nodes: LegacyNode[];
  steps: LegacyStep[];
  skippedDeletedRoots: number;
  unreachableNodeIds: string[];
};

type PartGroup = {
  // Mã của sản phẩm mới; khác `originalCode` khi phải thêm hậu tố.
  code: string;
  originalCode: string;
  partIds: string[];
  representative: LegacyNode;
  root: RootProduct;
  newItemId: string;
};

type Conflict = { code: string; reason: string; partIds: string[] };

type RenamedPart = {
  code: string;
  newCode: string;
  reason: string;
  partIds: string[];
};

type BomOwner = { ownerId: string; productId: string };

type NewLine = {
  id: string;
  product_id: string;
  item_id: string;
  quantity: number;
  product_operation_id: string | null;
  supplied_by: SuppliedByParty | null;
  note: string | null;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
};

type MergedLine = { productId: string; itemId: string; lineIds: string[] };

type ConversionReport = {
  dryRun: boolean;
  skipped: boolean;
  roots: number;
  skippedDeletedRoots: number;
  unreachableNodeIds: string[];
  partsConverted: number;
  items: { code: string; itemId: string; partIds: string[] }[];
  mergedLines: MergedLine[];
  renamedParts: RenamedPart[];
  conflicts: Conflict[];
  mismatchedRoots: string[];
};

class DryRunRollback extends Error {}

/** Chặn app cũ ghi vào BOM trong lúc chuyển; đọc vẫn được. */
async function lockLegacyTables(sql: Sql): Promise<void> {
  await sql`
    LOCK TABLE boms, bom_items, bom_operations, routing_operations IN SHARE MODE
  `;
}

async function isAlreadyConverted(sql: Sql): Promise<boolean> {
  const [{ converted }] = await sql<{ converted: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM bom_lines) OR EXISTS (SELECT 1 FROM product_operations)
      AS converted
  `;
  return converted;
}

async function loadLegacyBoms(sql: Sql): Promise<LegacyBoms> {
  const roots = await sql<RootProduct[]>`
    SELECT b.id AS "bomId", i.id AS "itemId", i.code, i.unit_id AS "unitId",
           i.partner_id AS "partnerId"
    FROM boms b JOIN items i ON i.id = b.item_id
    WHERE i.deleted_at IS NULL
    ORDER BY i.created_at, i.code
  `;
  const [{ count: skippedDeletedRoots }] = await sql<{ count: number }[]>`
    SELECT count(*)::int AS count FROM boms b JOIN items i ON i.id = b.item_id
    WHERE i.deleted_at IS NOT NULL
  `;
  const activeNodes = await sql<LegacyNode[]>`
    SELECT id, bom_id AS "bomId", parent_id AS "parentId", type, item_id AS "itemId", code, name,
           unit_id AS "unitId", image_file_id AS "imageFileId", quantity::float8 AS quantity,
           note, created_by AS "createdBy", created_at AS "createdAt", updated_at AS "updatedAt"
    FROM bom_items WHERE deleted_at IS NULL
    ORDER BY level, sort_order, created_at
  `;
  const steps = await sql<LegacyStep[]>`
    SELECT id, bom_id AS "ownerId", operation_id AS "operationId", type, sort_order AS "sortOrder",
           note, created_by AS "createdBy", created_at AS "createdAt", updated_at AS "updatedAt"
    FROM routing_operations WHERE deleted_at IS NULL
    UNION ALL
    SELECT id, bom_item_id, operation_id, type, sort_order, note, created_by, created_at,
           updated_at
    FROM bom_operations WHERE deleted_at IS NULL
    ORDER BY "sortOrder", "createdAt"
  `;

  const nodes = collectReachableNodes(roots, [...activeNodes]);
  const reachableIds = new Set(nodes.map((node) => node.id));
  return {
    roots: [...roots],
    nodes,
    steps: [...steps],
    skippedDeletedRoots,
    unreachableNodeIds: activeNodes
      .filter((node) => !reachableIds.has(node.id))
      .map((node) => node.id),
  };
}

/** Node còn sống mà cha đã xoá mềm (dữ liệu cũ lệch) hoặc thuộc sản phẩm đã xoá thì không chuyển. */
function collectReachableNodes(
  roots: RootProduct[],
  activeNodes: LegacyNode[],
): LegacyNode[] {
  const childrenByOwnerId = groupBy(
    activeNodes,
    (node) => node.parentId ?? node.bomId,
  );
  const collectSubtree = (ownerId: string): LegacyNode[] =>
    (childrenByOwnerId.get(ownerId) ?? []).flatMap((node) => [
      node,
      ...collectSubtree(node.id),
    ]);
  return roots.flatMap((root) => collectSubtree(root.bomId));
}

/**
 * Dấu vân tay nội dung một chủ BOM, độc lập với id: chuỗi công đoạn theo thứ tự và các dòng (cùng
 * khoá thì cộng định mức, rồi sắp theo khoá). Cây cũ và BOM mới cho cùng dấu nếu tương đương.
 */
function fingerprintContent(
  stepKeys: string[],
  lineKeys: { key: string; quantity: number }[],
): string {
  const quantityByKey = new Map<string, number>();
  for (const line of lineKeys) {
    quantityByKey.set(
      line.key,
      (quantityByKey.get(line.key) ?? 0) + line.quantity,
    );
  }
  const lines = [...quantityByKey]
    .map(([key, quantity]) => `${key}×${Number(quantity.toFixed(6))}`)
    .sort();
  return JSON.stringify({ steps: stepKeys, lines });
}

const stepKey = (step: { operationId: string; type: string }) =>
  `${step.operationId}/${step.type}`;

/** Khoá một dòng: vật tư theo item, sản phẩm con theo dấu của nó, kèm vị trí công đoạn được gắn. */
const lineKey = (
  line: { supplyItemId: string } | { subProductFingerprint: string },
  stepIndex: number | null,
) =>
  `${'supplyItemId' in line ? `S:${line.supplyItemId}` : `P:${line.subProductFingerprint}`}@${stepIndex ?? '-'}`;

const fingerprintSubProduct = (
  code: string,
  name: string,
  unitId: string,
  content: string,
) => JSON.stringify([code.trim().toLowerCase(), name.trim(), unitId, content]);

function createLegacyIndex(legacy: LegacyBoms) {
  const childrenByOwnerId = groupBy(
    legacy.nodes,
    (node) => node.parentId ?? node.bomId,
  );
  const stepsByOwnerId = groupBy(legacy.steps, (step) => step.ownerId);
  const rootByBomId = new Map(legacy.roots.map((root) => [root.bomId, root]));
  const fingerprintByOwnerId = new Map<string, string>();

  // ĐVT của sản phẩm con mới: ĐVT riêng của Part, không có thì ĐVT của sản phẩm gốc.
  const unitOfPart = (part: LegacyNode) =>
    part.unitId ?? rootByBomId.get(part.bomId)!.unitId;

  // Mọi dòng cũ sẽ gắn công đoạn đầu của chủ, nên vị trí là 0 khi chủ có công đoạn.
  const fingerprintOwner = (ownerId: string): string => {
    const cached = fingerprintByOwnerId.get(ownerId);
    if (cached) return cached;
    const steps = stepsByOwnerId.get(ownerId) ?? [];
    const stepIndex = steps.length ? 0 : null;
    const fingerprint = fingerprintContent(
      steps.map(stepKey),
      (childrenByOwnerId.get(ownerId) ?? []).map((node) => ({
        key: lineKey(
          node.type === 'SUPPLY'
            ? { supplyItemId: node.itemId! }
            : { subProductFingerprint: fingerprintPart(node) },
          stepIndex,
        ),
        quantity: node.quantity,
      })),
    );
    fingerprintByOwnerId.set(ownerId, fingerprint);
    return fingerprint;
  };
  const fingerprintPart = (part: LegacyNode): string =>
    fingerprintSubProduct(
      part.code!,
      part.name!,
      unitOfPart(part),
      fingerprintOwner(part.id),
    );

  return {
    childrenByOwnerId,
    stepsByOwnerId,
    rootByBomId,
    unitOfPart,
    fingerprintOwner,
    fingerprintPart,
  };
}

type LegacyIndex = ReturnType<typeof createLegacyIndex>;

/** Trả mã `<code>~n` đầu tiên chưa dùng và giữ chỗ mã đó trong `usedCodes` (chữ thường). */
function claimSuffixedCode(code: string, usedCodes: Set<string>): string {
  let suffix = 2;
  while (usedCodes.has(`${code}~${suffix}`.toLowerCase())) suffix++;
  const suffixedCode = `${code}~${suffix}`;
  usedCodes.add(suffixedCode.toLowerCase());
  return suffixedCode;
}

/**
 * Gom Part theo mã (không phân biệt hoa thường) rồi theo nội dung: mỗi nội dung thành một sản
 * phẩm con. Part đại diện là Part đầu tiên theo thứ tự sản phẩm gốc (cũ nhất trước): khách và ghi
 * chú của sản phẩm con lấy theo sản phẩm gốc của nó, và nội dung cũ nhất được giữ mã gốc.
 */
async function groupParts(
  sql: Sql,
  legacy: LegacyBoms,
  index: LegacyIndex,
): Promise<PartGroup[]> {
  const parts = legacy.nodes.filter((node) => node.type === 'COMPONENT');
  const partsByCode = groupBy(parts, (part) => part.code!.trim().toLowerCase());
  const takenCodes = new Set(
    (
      await sql<{ code: string }[]>`
        SELECT DISTINCT lower(trim(code)) AS code FROM items WHERE deleted_at IS NULL
      `
    ).map(({ code }) => code),
  );
  // Hậu tố không được đè lên item đang có lẫn mã của một Part khác.
  const usedCodes = new Set([...takenCodes, ...partsByCode.keys()]);

  return [...partsByCode].flatMap(([codeKey, sameCodeParts]) => {
    const originalCode = sameCodeParts[0].code!.trim();
    const variants = [
      ...groupBy(sameCodeParts, index.fingerprintPart).values(),
    ];
    return variants.map((variantParts, variantIndex) => {
      const [representative] = variantParts;
      let code = originalCode;
      if (variantIndex > 0 || takenCodes.has(codeKey)) {
        code = claimSuffixedCode(originalCode, usedCodes);
      }
      return {
        code,
        originalCode,
        partIds: variantParts.map((part) => part.id),
        representative,
        root: index.rootByBomId.get(representative.bomId)!,
        newItemId: randomUUID(),
      };
    });
  });
}

function describeRenamedParts(groups: PartGroup[]): RenamedPart[] {
  const variantCountByCode = new Map<string, number>();
  for (const group of groups) {
    const count = variantCountByCode.get(group.originalCode) ?? 0;
    variantCountByCode.set(group.originalCode, count + 1);
  }
  return groups
    .filter((group) => group.code !== group.originalCode)
    .map((group) => {
      let reason = 'Trùng mã một item đang có';
      if (variantCountByCode.get(group.originalCode)! > 1) {
        reason = 'Cùng mã nhưng khác nội dung';
      }
      return {
        code: group.originalCode,
        newCode: group.code,
        reason,
        partIds: group.partIds,
      };
    });
}

function findQuantityConflicts(
  groups: PartGroup[],
  legacy: LegacyBoms,
): Conflict[] {
  const fractionalPartIds = new Set(
    legacy.nodes
      .filter(
        (node) => node.type === 'COMPONENT' && !Number.isInteger(node.quantity),
      )
      .map((node) => node.id),
  );
  return groups
    .filter((group) =>
      group.partIds.some((partId) => fractionalPartIds.has(partId)),
    )
    .map((group) => ({
      code: group.originalCode,
      reason: 'Định mức Part không nguyên',
      partIds: group.partIds,
    }));
}

async function insertSubProductItems(
  sql: Sql,
  groups: PartGroup[],
  index: LegacyIndex,
): Promise<void> {
  if (!groups.length) return;
  await sql`
    INSERT INTO items ${sql(
      groups.map(({ representative: part, root, code, newItemId }) => ({
        id: newItemId,
        code,
        revision: 'R01',
        name: part.name!.trim(),
        type: ItemType.FG,
        status: ItemStatus.ACTIVE,
        unit_id: index.unitOfPart(part),
        image_file_id: part.imageFileId,
        partner_id: root.partnerId,
        note: `Chuyển từ Part của ${root.code}`,
        created_by: part.createdBy,
      })),
    )}
  `;
}

async function insertProductOperations(
  sql: Sql,
  owners: BomOwner[],
  index: LegacyIndex,
): Promise<void> {
  const productOperationRows = owners.flatMap(({ ownerId, productId }) =>
    (index.stepsByOwnerId.get(ownerId) ?? []).map((step) => ({
      id: step.id,
      product_id: productId,
      operation_id: step.operationId,
      type: step.type,
      sort_order: step.sortOrder,
      note: step.note,
      created_by: step.createdBy,
      created_at: step.createdAt,
      updated_at: step.updatedAt,
    })),
  );
  if (productOperationRows.length) {
    await sql`INSERT INTO product_operations ${sql(productOperationRows)}`;
  }
}

/**
 * Dòng BOM của mỗi chủ, gắn công đoạn đầu của chủ. Hai node cùng item dưới một chủ (hai Part giống
 * nhau cùng cha) thành một dòng, cộng định mức, giữ `id` của node đầu và ghi vào báo cáo.
 */
function buildLines(
  owners: BomOwner[],
  newItemIdByPartId: Map<string, string>,
  index: LegacyIndex,
): { lines: NewLine[]; mergedLines: MergedLine[] } {
  const ownerLines = owners.flatMap(({ ownerId, productId }) => {
    const firstStepId = index.stepsByOwnerId.get(ownerId)?.[0]?.id ?? null;
    const nodesByItemId = groupBy(
      index.childrenByOwnerId.get(ownerId) ?? [],
      (node) =>
        node.type === 'SUPPLY' ? node.itemId! : newItemIdByPartId.get(node.id)!,
    );
    return [...nodesByItemId].map(([itemId, [firstNode, ...otherNodes]]) => ({
      line: {
        id: firstNode.id,
        product_id: productId,
        item_id: itemId,
        quantity: [firstNode, ...otherNodes].reduce(
          (total, node) => total + node.quantity,
          0,
        ),
        product_operation_id: firstStepId,
        supplied_by:
          firstNode.type === 'SUPPLY' ? SuppliedByParty.PURCHASED : null,
        note: firstNode.note,
        created_by: firstNode.createdBy,
        created_at: firstNode.createdAt,
        updated_at: firstNode.updatedAt,
      },
      mergedNodeIds: otherNodes.length
        ? [firstNode.id, ...otherNodes.map((node) => node.id)]
        : [],
      productId,
      itemId,
    }));
  });

  return {
    lines: ownerLines.map(({ line }) => line),
    mergedLines: ownerLines
      .filter(({ mergedNodeIds }) => mergedNodeIds.length)
      .map(({ productId, itemId, mergedNodeIds }) => ({
        productId,
        itemId,
        lineIds: mergedNodeIds,
      })),
  };
}

/** Đọc lại bảng mới, lấy dấu từng sản phẩm gốc như cây cũ và trả về mã các sản phẩm lệch. */
async function findMismatchedRoots(
  sql: Sql,
  legacy: LegacyBoms,
  index: LegacyIndex,
  // Cây cũ so theo mã gốc, nên mã có hậu tố không bị tính là lệch.
  originalCodeByItemId: Map<string, string>,
): Promise<string[]> {
  const lines = await sql<
    {
      productId: string;
      itemId: string;
      itemType: ItemType;
      quantity: number;
      productOperationId: string | null;
    }[]
  >`
    SELECT l.product_id AS "productId", l.item_id AS "itemId", i.type AS "itemType",
           l.quantity::float8 AS quantity, l.product_operation_id AS "productOperationId"
    FROM bom_lines l JOIN items i ON i.id = l.item_id
  `;
  const steps = await sql<
    { id: string; productId: string; operationId: string; type: string }[]
  >`
    SELECT id, product_id AS "productId", operation_id AS "operationId", type
    FROM product_operations ORDER BY sort_order, created_at
  `;
  const subProducts = await sql<
    { id: string; code: string; name: string; unitId: string }[]
  >`
    SELECT id, code, name, unit_id AS "unitId" FROM items
    WHERE id IN (SELECT item_id FROM bom_lines)
  `;
  // `groupBy` nhận mảng thường; kết quả của `postgres` là `RowList`.
  const linesByProductId = groupBy([...lines], (line) => line.productId);
  const stepsByProductId = groupBy([...steps], (step) => step.productId);
  const subProductById = new Map(
    subProducts.map((subProduct) => [subProduct.id, subProduct] as const),
  );
  const fingerprintByProductId = new Map<string, string>();

  const fingerprintProduct = (productId: string): string => {
    const cached = fingerprintByProductId.get(productId);
    if (cached) return cached;
    const productSteps = stepsByProductId.get(productId) ?? [];
    const stepIndexById = new Map(
      productSteps.map((step, stepIndex) => [step.id, stepIndex] as const),
    );
    const fingerprint = fingerprintContent(
      productSteps.map(stepKey),
      (linesByProductId.get(productId) ?? []).map((line) => {
        const stepIndex = line.productOperationId
          ? (stepIndexById.get(line.productOperationId) ?? null)
          : null;
        const subProduct = subProductById.get(line.itemId)!;
        return {
          key: lineKey(
            line.itemType === ItemType.SUPPLY
              ? { supplyItemId: line.itemId }
              : {
                  subProductFingerprint: fingerprintSubProduct(
                    originalCodeByItemId.get(line.itemId) ?? subProduct.code,
                    subProduct.name,
                    subProduct.unitId,
                    fingerprintProduct(line.itemId),
                  ),
                },
            stepIndex,
          ),
          quantity: line.quantity,
        };
      }),
    );
    fingerprintByProductId.set(productId, fingerprint);
    return fingerprint;
  };

  return legacy.roots
    .filter(
      (root) =>
        fingerprintProduct(root.itemId) !== index.fingerprintOwner(root.bomId),
    )
    .map((root) => root.code);
}

async function convert(sql: Sql, dryRun: boolean): Promise<ConversionReport> {
  const emptyReport: ConversionReport = {
    dryRun,
    skipped: false,
    roots: 0,
    skippedDeletedRoots: 0,
    unreachableNodeIds: [],
    partsConverted: 0,
    items: [],
    mergedLines: [],
    renamedParts: [],
    conflicts: [],
    mismatchedRoots: [],
  };
  await lockLegacyTables(sql);
  if (await isAlreadyConverted(sql)) return { ...emptyReport, skipped: true };

  const legacy = await loadLegacyBoms(sql);
  const index = createLegacyIndex(legacy);
  const groups = await groupParts(sql, legacy, index);
  const conflicts = findQuantityConflicts(groups, legacy);
  const plannedReport: ConversionReport = {
    ...emptyReport,
    roots: legacy.roots.length,
    skippedDeletedRoots: legacy.skippedDeletedRoots,
    unreachableNodeIds: legacy.unreachableNodeIds,
    partsConverted: groups.flatMap((group) => group.partIds).length,
    items: groups.map(({ code, newItemId, partIds }) => ({
      code,
      itemId: newItemId,
      partIds,
    })),
    renamedParts: describeRenamedParts(groups),
    conflicts,
  };
  if (conflicts.length) return plannedReport;

  const newItemIdByPartId = new Map(
    groups.flatMap((group) =>
      group.partIds.map((partId) => [partId, group.newItemId] as const),
    ),
  );
  // Chỉ Part đại diện mang dòng con và công đoạn sang; các Part cùng nhóm giống hệt nó.
  const owners: BomOwner[] = [
    ...legacy.roots.map((root) => ({
      ownerId: root.bomId,
      productId: root.itemId,
    })),
    ...groups.map((group) => ({
      ownerId: group.representative.id,
      productId: group.newItemId,
    })),
  ];
  const { lines, mergedLines } = buildLines(owners, newItemIdByPartId, index);

  await insertSubProductItems(sql, groups, index);
  await insertProductOperations(sql, owners, index);
  if (lines.length) {
    await sql`INSERT INTO bom_lines ${sql(lines)}`;
  }

  return {
    ...plannedReport,
    mergedLines,
    mismatchedRoots: await findMismatchedRoots(
      sql,
      legacy,
      index,
      new Map(groups.map((group) => [group.newItemId, group.originalCode])),
    ),
  };
}

function printReport(
  report: ConversionReport | undefined,
  reportPath: string | undefined,
): void {
  if (!report) return;
  if (reportPath) writeFileSync(reportPath, JSON.stringify(report, null, 2));
  if (report.skipped) {
    console.log('BOM đã được chuyển trước đó, bỏ qua.');
    return;
  }
  console.log(
    [
      `${report.dryRun ? '[dry-run] ' : ''}${report.roots} sản phẩm có BOM`,
      `${report.skippedDeletedRoots} BOM của sản phẩm đã xoá bị bỏ qua`,
      `${report.unreachableNodeIds.length} node không thuộc sản phẩm còn sống bị bỏ qua`,
      `${report.partsConverted} Part → ${report.items.length} sản phẩm con`,
      `${report.mergedLines.length} dòng gộp`,
      `${report.renamedParts.length} mã đổi tên`,
      `${report.conflicts.length} xung đột`,
      `${report.mismatchedRoots.length} sản phẩm lệch cấu trúc`,
    ].join('\n'),
  );
  for (const renamed of report.renamedParts) {
    console.log(
      `  Đổi mã "${renamed.code}" → "${renamed.newCode}": ${renamed.reason}`,
    );
  }
  for (const conflict of report.conflicts) {
    console.log(`  Xung đột mã "${conflict.code}": ${conflict.reason}`);
  }
  for (const code of report.mismatchedRoots) {
    console.log(`  Lệch cấu trúc: ${code}`);
  }
}

async function main(): Promise<void> {
  const { DATABASE_URL } = process.env;
  if (!DATABASE_URL) throw new Error('Thiếu DATABASE_URL');
  const dryRun = process.argv.includes('--dry-run');
  const reportFlagIndex = process.argv.indexOf('--report');
  const reportPath =
    reportFlagIndex > 0 ? process.argv[reportFlagIndex + 1] : undefined;

  const sql = postgres(DATABASE_URL, {
    connection: { TimeZone: 'UTC' },
    onnotice: () => undefined,
  });
  let report: ConversionReport | undefined;
  try {
    await sql.begin(async (tx) => {
      report = await convert(tx, dryRun);
      if (report.conflicts.length || report.mismatchedRoots.length) {
        throw new Error('Có xung đột hoặc lệch cấu trúc, đã rollback.');
      }
      if (dryRun) throw new DryRunRollback();
    });
  } catch (error) {
    if (!(error instanceof DryRunRollback)) {
      printReport(report, reportPath);
      throw error;
    }
  } finally {
    await sql.end();
  }
  printReport(report, reportPath);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
