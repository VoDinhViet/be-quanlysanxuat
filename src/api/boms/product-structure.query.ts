import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';

import { groupBy } from '../../common/utils/array.js';
import { roundDecimal } from '../../common/utils/decimal.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import { bomLines, items, ItemType } from '../../database/schemas/index.js';

export type StructureLine = {
  id: string;
  productId: string;
  itemId: string;
  itemType: ItemType;
  quantity: number;
  productOperationId: string | null;
};

export async function loadBomLinesByProductId(
  db: Database | DbTransaction,
  rootProductId: string,
): Promise<Map<string, StructureLine[]>> {
  const linesByProductId = new Map<string, StructureLine[]>();
  let productIds = [rootProductId];

  while (productIds.length) {
    const lines = await db
      .select({
        id: bomLines.id,
        productId: bomLines.productId,
        itemId: bomLines.itemId,
        itemType: items.type,
        quantity: bomLines.quantity,
        productOperationId: bomLines.productOperationId,
      })
      .from(bomLines)
      .innerJoin(items, eq(items.id, bomLines.itemId))
      .where(
        and(
          inArray(bomLines.productId, productIds),
          isNull(bomLines.deletedAt),
        ),
      )
      .orderBy(asc(bomLines.createdAt));

    const linesOfLevel = groupBy(lines, (line) => line.productId);
    for (const productId of productIds) {
      linesByProductId.set(productId, linesOfLevel.get(productId) ?? []);
    }
    productIds = [
      ...new Set(
        lines
          .filter((line) => line.itemType === ItemType.FG)
          .map((line) => line.itemId),
      ),
    ].filter((productId) => !linesByProductId.has(productId));
  }

  return linesByProductId;
}

export function ensureNotOnPath(path: string[], productId: string): void {
  if (path.includes(productId)) {
    throw new Error(`BOM có vòng: ${[...path, productId].join(' → ')}`);
  }
}

export function sumSupplyQuantities(
  linesByProductId: Map<string, StructureLine[]>,
  rootProductId: string,
): Map<string, number> {
  const totalsByItemId = new Map<string, number>();

  const addLinesOf = (
    productId: string,
    multiplier: number,
    path: string[],
  ) => {
    ensureNotOnPath(path, productId);
    for (const line of linesByProductId.get(productId) ?? []) {
      const quantity = roundDecimal(multiplier * line.quantity, 6);
      if (line.itemType === ItemType.FG) {
        addLinesOf(line.itemId, quantity, [...path, productId]);
      } else {
        totalsByItemId.set(
          line.itemId,
          roundDecimal((totalsByItemId.get(line.itemId) ?? 0) + quantity, 6),
        );
      }
    }
  };
  addLinesOf(rootProductId, 1, []);

  return totalsByItemId;
}

export function productTreeIdsQuery(productIds: string[]): SQL {
  return sql`(
    WITH RECURSIVE tree(product_id) AS (
      SELECT id FROM items WHERE id IN ${productIds}
      UNION
      SELECT bom_lines.item_id
      FROM tree
      JOIN bom_lines ON bom_lines.product_id = tree.product_id AND bom_lines.deleted_at IS NULL
      JOIN items ON items.id = bom_lines.item_id AND items.type = ${ItemType.FG}
    )
    SELECT product_id FROM tree
  )`;
}

export function itemAndParentProductIdsQuery(itemIds: string[]): SQL {
  return sql`(
    WITH RECURSIVE used(item_id) AS (
      SELECT id FROM items WHERE id IN ${itemIds}
      UNION
      SELECT bom_lines.product_id
      FROM used
      JOIN bom_lines ON bom_lines.item_id = used.item_id AND bom_lines.deleted_at IS NULL
    )
    SELECT item_id FROM used
  )`;
}
