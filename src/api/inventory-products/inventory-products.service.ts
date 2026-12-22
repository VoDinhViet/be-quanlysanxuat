import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  isNull,
  or,
  sql,
} from 'drizzle-orm';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OrderBy } from '../../constants/app.constant.js';
import {
  buildXlsxBuffer,
  ensureExportWithinLimit,
  EXPORT_ROW_LIMIT,
  XLSX_MIME,
} from '../../common/utils/excel.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { getFileTimestamp } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database } from '../../database/database.type.js';
import {
  files,
  inventoryIssues,
  inventoryReceipts,
  InventoryReferenceType,
  inventoryTransactions,
  items,
  ItemStatus,
  ItemType,
  orderItems,
  orders,
  outboundOrders,
  productionJobs,
  units,
  users,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  balanceByItemSubquery,
  openOrderDemandByItemSubquery,
  stockStatusCondition,
} from '../inventory/inventory.query.js';
import { outboundHeldQuantityByItemSubquery } from '../outbound-orders/outbound-orders.query.js';
import type { ExportInventoryProductsReq } from './schemas/export-inventory-products.req.schema.js';
import type { GetInventoryProductsReq } from './schemas/get-inventory-products.req.schema.js';
import type { GetProductLedgerReq } from './schemas/get-product-ledger.req.schema.js';
import { INVENTORY_PRODUCT_EXPORT_COLUMNS } from './inventory-products.export.js';
import {
  productLedgerDateRangeCondition,
  productLedgerSubquery,
} from './product-ledger.query.js';
import { z } from 'zod';
import {
  inventoryProductResSchema,
  type InventoryProductRes,
} from './schemas/inventory-product.res.schema.js';
import {
  productLedgerEntryResSchema,
  type ProductLedgerEntryRes,
} from './schemas/product-ledger-entry.res.schema.js';

/** Tồn kho thành phẩm (FG). Vật tư SUPPLY nằm ở `inventory-supplies`, hai nhánh không đọc chéo nhau
 * (`docs/CODEMAPS/inventory.md`). */
@Injectable()
export class InventoryProductsService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Liệt kê mọi thành phẩm ACTIVE, kể cả chưa từng phát sinh kho. Không phân trang `items` rồi
   * tra tồn riêng: filter `status` là giá trị tính nên toàn bộ join + tính toán phải nằm trong một
   * `.select()` duy nhất. */
  async getInventoryProducts(
    query: GetInventoryProductsReq,
  ): Promise<OffsetPaginatedDto<InventoryProductRes>> {
    const stock = balanceByItemSubquery(this.db, query.asOfDate);
    const openOrderDemand = openOrderDemandByItemSubquery(this.db);
    const outboundHeld = outboundHeldQuantityByItemSubquery(this.db);
    const keyword = query.q ? containsPattern(query.q) : undefined;

    const onHandSql = () => sql<number>`coalesce(${stock.onHand}, 0)`;
    const reservedSql = () =>
      sql<number>`coalesce(${outboundHeld.heldQuantity}, 0)`;
    const bomDemandSql = () =>
      sql<number>`greatest(coalesce(${openOrderDemand.demand}, 0) - (${reservedSql()}), 0)`;
    const availableSql = () =>
      sql<number>`(${onHandSql()}) - (${reservedSql()}) - (${bomDemandSql()})`;

    const where = and(
      isNull(items.deletedAt),
      eq(items.status, ItemStatus.ACTIVE),
      eq(items.type, ItemType.FG),
      query.itemId ? eq(items.id, query.itemId) : undefined,
      keyword
        ? or(
            unaccentILike(items.code, keyword),
            unaccentILike(items.revision, keyword),
            unaccentILike(items.name, keyword),
          )
        : undefined,
      query.status
        ? stockStatusCondition(availableSql, query.status)
        : undefined,
    );

    const [products, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: items.id,
          code: items.code,
          revision: items.revision,
          name: items.name,
          unit: getTableColumns(units),
          image: getTableColumns(files),
          onHand: onHandSql().mapWith(Number).as('on_hand'),
          okOnHand: sql<number>`coalesce(${stock.okOnHand}, 0)`
            .mapWith(Number)
            .as('ok_on_hand'),
          ngOnHand: sql<number>`coalesce(${stock.ngOnHand}, 0)`
            .mapWith(Number)
            .as('ng_on_hand'),
          reserved: reservedSql().mapWith(Number).as('reserved'),
          bomDemand: bomDemandSql().mapWith(Number).as('bom_demand'),
          available: availableSql().mapWith(Number).as('available'),
        })
        .from(items)
        .innerJoin(units, eq(units.id, items.unitId))
        .leftJoin(files, eq(files.id, items.imageFileId))
        .leftJoin(stock, eq(stock.itemId, items.id))
        .leftJoin(openOrderDemand, eq(openOrderDemand.itemId, items.id))
        .leftJoin(outboundHeld, eq(outboundHeld.itemId, items.id))
        .where(where)
        .orderBy(asc(items.code))
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db
        .select({ total: count() })
        .from(items)
        .leftJoin(stock, eq(stock.itemId, items.id))
        .leftJoin(openOrderDemand, eq(openOrderDemand.itemId, items.id))
        .leftJoin(outboundHeld, eq(outboundHeld.itemId, items.id))
        .where(where),
    ]);

    return new OffsetPaginatedDto(
      z.array(inventoryProductResSchema).parse(products),
      new OffsetPaginationDto(total, query),
    );
  }

  /** Lấy số liệu qua `getInventoryProducts` để file khớp màn hình. */
  async exportInventoryProducts(
    query: ExportInventoryProductsReq,
  ): Promise<StreamableFile> {
    const { data: products } = await this.getInventoryProducts({
      ...query,
      page: 1,
      limit: EXPORT_ROW_LIMIT + 1,
      order: OrderBy.ASC,
    });
    ensureExportWithinLimit(products.length);

    const buffer = await buildXlsxBuffer(
      'Tồn kho thành phẩm',
      INVENTORY_PRODUCT_EXPORT_COLUMNS,
      products,
    );

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="inventory-products-${getFileTimestamp()}.xlsx"`,
    });
  }

  /** Sổ cái (thẻ kho) của một thành phẩm: bút toán kèm tồn luỹ kế `balanceAfter` sau từng giao
   * dịch (`docs/CODEMAPS/inventory.md`). */
  async getProductLedger(
    itemId: string,
    query: GetProductLedgerReq,
  ): Promise<OffsetPaginatedDto<ProductLedgerEntryRes>> {
    await this.ensureFinishedGoodExists(itemId);

    const ledger = productLedgerSubquery(this.db, itemId);

    const [ledgerEntries, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: ledger.id,
          transactionDate: ledger.transactionDate,
          createdAt: ledger.createdAt,
          quantity: ledger.quantity,
          qualityStatus: ledger.qualityStatus,
          balanceAfter: ledger.balanceAfter,
          inventoryReceipt: getTableColumns(inventoryReceipts),
          inventoryIssue: getTableColumns(inventoryIssues),
          productionJob: getTableColumns(productionJobs),
          order: getTableColumns(orders),
          outboundOrder: getTableColumns(outboundOrders),
          note: sql<
            string | null
          >`coalesce(${inventoryReceipts.note}, ${inventoryIssues.note})`,
          creatorBy: getTableColumns(users),
        })
        .from(ledger)
        .leftJoin(
          inventoryReceipts,
          and(
            eq(ledger.referenceType, InventoryReferenceType.INVENTORY_RECEIPT),
            eq(inventoryReceipts.id, ledger.referenceId),
          ),
        )
        .leftJoin(
          inventoryIssues,
          and(
            eq(ledger.referenceType, InventoryReferenceType.INVENTORY_ISSUE),
            eq(inventoryIssues.id, ledger.referenceId),
          ),
        )
        .leftJoin(
          productionJobs,
          eq(
            productionJobs.id,
            sql`coalesce(${inventoryReceipts.productionJobId}, ${inventoryIssues.productionJobId})`,
          ),
        )
        .leftJoin(orderItems, eq(orderItems.id, ledger.orderItemId))
        .leftJoin(orders, eq(orders.id, orderItems.orderId))
        .leftJoin(
          outboundOrders,
          eq(outboundOrders.id, inventoryIssues.outboundOrderId),
        )
        .leftJoin(users, eq(users.id, ledger.createdBy))
        .where(
          productLedgerDateRangeCondition(
            ledger.transactionDate,
            query.startDate,
            query.endDate,
          ),
        )
        .orderBy(
          desc(ledger.transactionDate),
          desc(ledger.createdAt),
          desc(ledger.id),
        )
        .limit(query.limit)
        .offset(getOffset(query)),
      // Đếm thẳng trên `inventory_transactions` cùng điều kiện, không qua `ledger` (khỏi chạy window
      // function chỉ để đếm).
      this.db
        .select({ total: count() })
        .from(inventoryTransactions)
        .where(
          and(
            eq(inventoryTransactions.itemId, itemId),
            productLedgerDateRangeCondition(
              inventoryTransactions.transactionDate,
              query.startDate,
              query.endDate,
            ),
          ),
        ),
    ]);

    return new OffsetPaginatedDto(
      z.array(productLedgerEntryResSchema).parse(ledgerEntries),
      new OffsetPaginationDto(total, query),
    );
  }

  private async ensureFinishedGoodExists(itemId: string): Promise<void> {
    const [existing] = await this.db
      .select({ id: items.id })
      .from(items)
      .where(
        and(
          eq(items.id, itemId),
          isNull(items.deletedAt),
          eq(items.type, ItemType.FG),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND);
    }
  }
}
