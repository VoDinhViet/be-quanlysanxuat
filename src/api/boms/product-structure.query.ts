import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';

import { groupBy } from '../../common/utils/array.js';
import { roundDecimal } from '../../common/utils/decimal.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  bomLines,
  items,
  ItemType,
  SuppliedByParty,
} from '../../database/schemas/index.js';

export type StructureLine = {
  id: string;
  productId: string;
  itemId: string;
  itemType: ItemType;
  quantity: number;
  productOperationId: string | null;
  suppliedBy: SuppliedByParty | null;
  sortOrder: number;
};

/** Dòng BOM còn hiệu lực của `rootProductId` và mọi sản phẩm con lồng trong nó, gom theo sản phẩm
 * sở hữu. Nạp theo từng cấp, mỗi cấp một truy vấn; sản phẩm đã nạp thì không nạp lại, nên dừng được
 * cả khi dữ liệu có vòng. */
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
        suppliedBy: bomLines.suppliedBy,
        sortOrder: bomLines.sortOrder,
      })
      .from(bomLines)
      .innerJoin(items, eq(items.id, bomLines.itemId))
      .where(
        and(
          inArray(bomLines.productId, productIds),
          isNull(bomLines.deletedAt),
        ),
      )
      .orderBy(asc(bomLines.sortOrder), asc(bomLines.createdAt));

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

/** Gặp lại một sản phẩm trên chính đường đi từ gốc xuống: dữ liệu có vòng mà kiểm `E371` lúc ghi
 * lẽ ra đã chặn. Báo lỗi thay vì đệ quy mãi hoặc âm thầm bỏ bớt cấp. */
export function ensureNotOnPath(path: string[], productId: string): void {
  if (path.includes(productId)) {
    throw new Error(`BOM có vòng: ${[...path, productId].join(' → ')}`);
  }
}

/** Định mức vật tư đã bung cho một đơn vị `rootProductId`: định mức nhân dồn qua các cấp sản phẩm
 * con, gộp theo vật tư, tách theo nguồn cấp. Làm tròn scale 6 ở mỗi bước nhân như cột `numeric(18, 6)`. */
export function sumSupplyQuantities(
  linesByProductId: Map<string, StructureLine[]>,
  rootProductId: string,
): Map<string, Record<SuppliedByParty, number>> {
  const totalsByItemId = new Map<string, Record<SuppliedByParty, number>>();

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
        const suppliedBy = line.suppliedBy ?? SuppliedByParty.COMPANY;
        const totals = totalsByItemId.get(line.itemId) ?? {
          [SuppliedByParty.COMPANY]: 0,
          [SuppliedByParty.PARTNER]: 0,
        };
        totals[suppliedBy] = roundDecimal(totals[suppliedBy] + quantity, 6);
        totalsByItemId.set(line.itemId, totals);
      }
    }
  };
  addLinesOf(rootProductId, 1, []);

  return totalsByItemId;
}

/**
 * Truy vấn con (có ngoặc, dùng sau `IN`) trả id của `productIds` cùng mọi sản phẩm con lồng trong
 * BOM của chúng, ở bất kỳ độ sâu nào.
 *
 * Rules:
 * - `productIds` không được rỗng.
 * - `UNION` chỉ trên id nên dừng được cả khi dữ liệu có vòng.
 */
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

/** Ngược chiều `productTreeIdsQuery`: id của `itemIds` cùng mọi sản phẩm chứa chúng, trực tiếp hay
 * qua sản phẩm con. Cùng hai quy tắc: `itemIds` không rỗng, `UNION` trên id. */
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
