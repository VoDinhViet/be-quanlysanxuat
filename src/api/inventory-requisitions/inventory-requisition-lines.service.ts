import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  count,
  eq,
  getTableColumns,
  inArray,
  isNull,
  or,
  sql,
} from 'drizzle-orm';

import { roundDecimal } from '../../common/utils/decimal.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import type { Database } from '../../database/database.type.js';
import {
  files,
  inventoryBalances,
  inventoryRequisitionItems,
  items,
  ItemType,
  productionJobBomItems,
  ProductionJobBomItemType,
  productionJobIssues,
  units,
} from '../../database/schemas/index.js';
import { availableQuantityByItemSubquery } from '../inventory/available-quantity.query.js';
import { jobIssueDemandSubquery } from '../inventory/item-stock.query.js';
import type { GetRequisitionLinesReq } from './schemas/get-requisition-lines.req.schema.js';
import {
  awaitingIssueQuantityByJobItemSubquery,
  issuedQuantityByJobItemSubquery,
  requisitionStockColumns,
  reservedQuantitySubquery,
} from './inventory-requisitions.query.js';
import { z } from 'zod';
import {
  requisitionLineResSchema,
  type RequisitionLineRes,
} from './schemas/requisition-line.res.schema.js';

/** Phần đọc thuần của phiếu lãnh, tách khỏi `InventoryRequisitionsService` vì cùng một bộ join tính
 * "6 số" (SL BOM/Đã lãnh/Tồn/Đã giữ/Có thể lãnh/Khả dụng). Không method nào ghi.
 * See `docs/CODEMAPS/inventory.md`. */
@Injectable()
export class InventoryRequisitionLinesService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Tab "Chi tiết vật tư lãnh" của phiếu đã lưu, cùng khuôn `PurchaseRequestsService`
   * (`.select()` thủ công vì mọi cột số đều là cột tính). `bomQuantity`/`issuedQuantity` là `null`
   * khi phiếu không gắn Job (`type = OTHER`). */
  async getRequisitionLines(
    requisitionId: string,
    scope: { productionJobId: string | null },
  ) {
    const demand = jobIssueDemandSubquery(this.db, {
      productionJobId: scope.productionJobId,
    });
    const issued = issuedQuantityByJobItemSubquery(this.db);
    const awaiting = awaitingIssueQuantityByJobItemSubquery(this.db);
    const reserved = reservedQuantitySubquery(this.db);
    // "Khả dụng" cùng nguồn màn Tồn kho vật tư; khác "Có thể lãnh" (`issuableQuantity`, tồn − đã
    // giữ) là số dùng để chặn thao tác.
    const available = availableQuantityByItemSubquery(this.db);

    const rows = await this.db
      .select({
        id: inventoryRequisitionItems.id,
        quantity: inventoryRequisitionItems.quantity,
        note: inventoryRequisitionItems.note,
        item: getTableColumns(items),
        unit: getTableColumns(units),
        imageFile: getTableColumns(files),
        bomQuantity: demand.bomDemand,
        issuedQuantity: issued.quantity,
        awaitingIssueQuantity: awaiting.quantity,
        ...requisitionStockColumns(reserved),
        availableQuantity: available.availableQuantity,
      })
      .from(inventoryRequisitionItems)
      .innerJoin(items, eq(items.id, inventoryRequisitionItems.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .leftJoin(files, eq(files.id, items.imageFileId))
      .leftJoin(demand, eq(demand.itemId, items.id))
      .leftJoin(
        issued,
        scope.productionJobId
          ? and(
              eq(issued.productionJobId, scope.productionJobId),
              eq(issued.itemId, items.id),
            )
          : sql`false`,
      )
      .leftJoin(
        awaiting,
        scope.productionJobId
          ? and(
              eq(awaiting.productionJobId, scope.productionJobId),
              eq(awaiting.itemId, items.id),
            )
          : sql`false`,
      )
      .leftJoin(inventoryBalances, eq(inventoryBalances.itemId, items.id))
      .leftJoin(reserved, eq(reserved.itemId, items.id))
      .innerJoin(available, eq(available.itemId, items.id))
      .where(eq(inventoryRequisitionItems.requisitionId, requisitionId))
      .orderBy(
        asc(inventoryRequisitionItems.sortOrder),
        asc(inventoryRequisitionItems.createdAt),
      );

    return rows;
  }

  /** Popup chọn vật tư, dùng chung cho "Lãnh từ LSX" và "Lãnh thủ công".
   *
   * Rules:
   * - Có `productionJobId`: chỉ trả vật tư thuộc `production_job_issues` của Job đó (cùng ràng buộc
   *   `E230` ở `InventoryRequisitionsService.validateRequisitionLines`; dùng `inArray` để `q` vẫn
   *   lọc được ở cả hai nhánh).
   * - Không Job: mọi vật tư SUPPLY chưa xoá; `bomQuantity`/`issuedQuantity`/`awaitingIssueQuantity`/
   *   `suggestedQuantity` luôn `null`.
   * - Có `productionJobOperationId`: chỉ còn vật tư có node SUPPLY gắn công đoạn đó;
   *   `operationQuantity` là Σ định mức đã bung ở đó và gợi ý không vượt số này. */
  async getRequisitionPickerLines(
    query: GetRequisitionLinesReq,
  ): Promise<OffsetPaginatedDto<RequisitionLineRes>> {
    const issued = issuedQuantityByJobItemSubquery(this.db);
    const awaiting = awaitingIssueQuantityByJobItemSubquery(this.db);
    const reserved = reservedQuantitySubquery(this.db);
    // "Khả dụng" cùng nguồn màn Tồn kho vật tư; khác "Có thể lãnh" (`issuableQuantity`, tồn − đã
    // giữ) là số dùng để chặn thao tác.
    const available = availableQuantityByItemSubquery(this.db);
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const { productionJobId, productionJobOperationId } = query;
    const operationSupplies = this.db
      .select({
        itemId: productionJobBomItems.itemId,
        operationQuantity:
          sql<number>`round(sum(${productionJobBomItems.plannedQuantity}), 6)`
            .mapWith(Number)
            .as('operation_quantity'),
      })
      .from(productionJobBomItems)
      .where(
        productionJobId && productionJobOperationId
          ? and(
              eq(productionJobBomItems.productionJobId, productionJobId),
              eq(
                productionJobBomItems.productionJobOperationId,
                productionJobOperationId,
              ),
              eq(
                productionJobBomItems.itemType,
                ProductionJobBomItemType.SUPPLY,
              ),
            )
          : sql`false`,
      )
      .groupBy(productionJobBomItems.itemId)
      .as('operation_supplies');

    const where = and(
      eq(items.type, ItemType.SUPPLY),
      isNull(items.deletedAt),
      keyword
        ? or(
            unaccentILike(items.code, keyword),
            unaccentILike(items.name, keyword),
          )
        : undefined,
      productionJobId
        ? inArray(
            items.id,
            this.db
              .select({ itemId: productionJobIssues.itemId })
              .from(productionJobIssues)
              .where(eq(productionJobIssues.productionJobId, productionJobId)),
          )
        : undefined,
      productionJobOperationId
        ? inArray(
            items.id,
            this.db
              .select({ itemId: operationSupplies.itemId })
              .from(operationSupplies),
          )
        : undefined,
    );

    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          item: getTableColumns(items),
          unit: getTableColumns(units),
          imageFile: getTableColumns(files),
          bomQuantity: productionJobIssues.requiredQty,
          issuedQuantity: issued.quantity,
          awaitingIssueQuantity: awaiting.quantity,
          operationQuantity: operationSupplies.operationQuantity,
          ...requisitionStockColumns(reserved),
          availableQuantity: available.availableQuantity,
        })
        .from(items)
        .innerJoin(units, eq(units.id, items.unitId))
        .leftJoin(files, eq(files.id, items.imageFileId))
        .leftJoin(
          productionJobIssues,
          productionJobId
            ? and(
                eq(productionJobIssues.productionJobId, productionJobId),
                eq(productionJobIssues.itemId, items.id),
              )
            : sql`false`,
        )
        .leftJoin(
          issued,
          productionJobId
            ? and(
                eq(issued.productionJobId, productionJobId),
                eq(issued.itemId, items.id),
              )
            : sql`false`,
        )
        .leftJoin(
          awaiting,
          productionJobId
            ? and(
                eq(awaiting.productionJobId, productionJobId),
                eq(awaiting.itemId, items.id),
              )
            : sql`false`,
        )
        .leftJoin(operationSupplies, eq(operationSupplies.itemId, items.id))
        .leftJoin(inventoryBalances, eq(inventoryBalances.itemId, items.id))
        .leftJoin(reserved, eq(reserved.itemId, items.id))
        .innerJoin(available, eq(available.itemId, items.id))
        .where(where)
        .orderBy(asc(items.code))
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db.select({ total: count() }).from(items).where(where),
    ]);

    const lines = rows.map((row) => {
      // `bomQuantity` null khi và chỉ khi không có `productionJobId`: có Job thì `where` đã giới hạn
      // vật tư thuộc BOM và join khớp đúng `(productionJobId, itemId)`.
      if (row.bomQuantity === null) {
        return {
          ...row,
          bomQuantity: null,
          issuedQuantity: null,
          awaitingIssueQuantity: null,
          suggestedQuantity: null,
          remainingBom: null,
          isFullyIssued: false,
        };
      }

      const issuedQuantity = row.issuedQuantity ?? 0;
      const awaitingIssueQuantity = row.awaitingIssueQuantity ?? 0;
      const bomQuantity = roundDecimal(row.bomQuantity);
      const remainingBom = Math.max(
        roundDecimal(bomQuantity - issuedQuantity - awaitingIssueQuantity),
        0,
      );
      return {
        ...row,
        bomQuantity,
        issuedQuantity,
        awaitingIssueQuantity,
        suggestedQuantity: roundDecimal(
          Math.max(
            0,
            Math.min(
              remainingBom,
              row.issuableQuantity,
              row.operationQuantity ?? Infinity,
            ),
          ),
        ),
        remainingBom,
        isFullyIssued: remainingBom <= 0,
      };
    });

    return new OffsetPaginatedDto(
      z.array(requisitionLineResSchema).parse(lines),
      new OffsetPaginationDto(total, query),
    );
  }
}
