import { Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gte,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { buildXlsxBuffer, XLSX_MIME } from '../../common/utils/excel.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import {
  exclusiveEndOfDay,
  getFileTimestamp,
  startOfVnDay,
} from '../../common/utils/time.js';
import type { Database } from '../../database/database.type.js';
import {
  files,
  items,
  orders,
  productionOrders,
  purchaseRequestItems,
  purchaseRequests,
  PurchaseRequestStatus,
  units,
} from '../../database/schemas/index.js';
import type { ExportPurchaseLedgerReq } from './schemas/export-purchase-ledger.req.schema.js';
import type { GetPurchaseLedgerReq } from './schemas/get-purchase-ledger.req.schema.js';
import { PurchaseLedgerItemResDto } from './dto/purchase-ledger-item.res.dto.js';
import { PurchaseLedgerStatus } from './purchase-ledger.constant.js';
import { PURCHASE_LEDGER_EXPORT_COLUMNS } from './purchase-ledger.export.js';
import {
  awardedSupplierSubquery,
  orderedQuantitySubquery,
  quotedQuantitySubquery,
  receivedQuantitySubquery,
} from './purchase-ledger.query.js';

type LedgerQuantityRefs = {
  orderedQuantity: SQL<number>;
  receivedQuantity: SQL<number>;
  quotedQuantity: SQL<number>;
};

/** `quotedQuantity` đọc từ `purchase-quotations`, `orderedQuantity` từ `purchase-orders` — cả hai
 * module đã có route ghi, nhưng `orderedQuantity` chỉ đếm PO `ORDERED` (PO `DRAFT` tự sinh từ duyệt
 * RFQ không tính) nên phần lớn dòng vẫn dừng ở `WAITING_TO_PURCHASE`/`QUOTING` cho tới khi PO được
 * `confirm` (`docs/CODEMAPS/purchasing.md`). */
@Injectable()
export class PurchaseLedgerService {
  private static readonly MAX_EXPORT_ROWS = 10_000;

  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getPurchaseLedgers(
    query: GetPurchaseLedgerReq,
  ): Promise<OffsetPaginatedDto<PurchaseLedgerItemResDto>> {
    const orderedAgg = orderedQuantitySubquery(this.db);
    const receivedAgg = receivedQuantitySubquery(this.db);
    const quotedAgg = quotedQuantitySubquery(this.db);
    const refs = this.buildQuantityRefs(orderedAgg, receivedAgg, quotedAgg);
    const awardedSupplier = awardedSupplierSubquery(this.db, query.supplierId);

    const where = this.buildLedgerFilters(query, refs, awardedSupplier);

    const [ledgerLines, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: purchaseRequestItems.id,
          quantity: purchaseRequestItems.quantity,
          note: purchaseRequestItems.note,
          item: getTableColumns(items),
          imageFile: getTableColumns(files),
          unit: getTableColumns(units),
          purchaseRequest: getTableColumns(purchaseRequests),
          productionOrder: getTableColumns(productionOrders),
          buyerPoNo: orders.buyerPoNo,
          requestNote: purchaseRequests.note,
          neededDate: purchaseRequests.neededDate,
          createdAt: purchaseRequests.createdAt,
          orderedQuantity: refs.orderedQuantity,
          receivedQuantity: refs.receivedQuantity,
          quotedQuantity: refs.quotedQuantity,
          status: this.buildLedgerStatus(refs),
          supplier: {
            id: awardedSupplier.supplierId,
            code: awardedSupplier.supplierCode,
            name: awardedSupplier.supplierName,
          },
        })
        .from(purchaseRequestItems)
        .innerJoin(
          purchaseRequests,
          eq(purchaseRequests.id, purchaseRequestItems.purchaseRequestId),
        )
        .innerJoin(items, eq(items.id, purchaseRequestItems.itemId))
        .innerJoin(units, eq(units.id, items.unitId))
        .leftJoin(files, eq(files.id, items.imageFileId))
        .leftJoin(
          productionOrders,
          eq(productionOrders.id, purchaseRequests.productionOrderId),
        )
        .leftJoin(orders, eq(orders.id, productionOrders.orderId))
        .leftJoin(
          orderedAgg,
          eq(orderedAgg.purchaseRequestItemId, purchaseRequestItems.id),
        )
        .leftJoin(
          receivedAgg,
          eq(receivedAgg.purchaseRequestItemId, purchaseRequestItems.id),
        )
        .leftJoin(
          quotedAgg,
          eq(quotedAgg.purchaseRequestItemId, purchaseRequestItems.id),
        )
        .leftJoin(
          awardedSupplier,
          eq(awardedSupplier.purchaseRequestItemId, purchaseRequestItems.id),
        )
        .where(where)
        .orderBy(desc(purchaseRequests.code), asc(items.code))
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db
        .select({ total: count() })
        .from(purchaseRequestItems)
        .innerJoin(
          purchaseRequests,
          eq(purchaseRequests.id, purchaseRequestItems.purchaseRequestId),
        )
        .innerJoin(items, eq(items.id, purchaseRequestItems.itemId))
        .leftJoin(
          orderedAgg,
          eq(orderedAgg.purchaseRequestItemId, purchaseRequestItems.id),
        )
        .leftJoin(
          receivedAgg,
          eq(receivedAgg.purchaseRequestItemId, purchaseRequestItems.id),
        )
        .leftJoin(
          quotedAgg,
          eq(quotedAgg.purchaseRequestItemId, purchaseRequestItems.id),
        )
        .leftJoin(
          awardedSupplier,
          eq(awardedSupplier.purchaseRequestItemId, purchaseRequestItems.id),
        )
        .where(where),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(PurchaseLedgerItemResDto, ledgerLines, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, query),
    );
  }

  /** Cắt im lặng ở `MAX_EXPORT_ROWS`, không báo lỗi khi vượt trần. */
  async exportPurchaseLedgers(
    query: ExportPurchaseLedgerReq,
  ): Promise<StreamableFile> {
    const orderedAgg = orderedQuantitySubquery(this.db);
    const receivedAgg = receivedQuantitySubquery(this.db);
    const quotedAgg = quotedQuantitySubquery(this.db);
    const refs = this.buildQuantityRefs(orderedAgg, receivedAgg, quotedAgg);
    const awardedSupplier = awardedSupplierSubquery(this.db, query.supplierId);

    const where = this.buildLedgerFilters(query, refs, awardedSupplier);

    const ledgerLines = await this.db
      .select({
        requestCode: purchaseRequests.code,
        itemCode: items.code,
        itemName: items.name,
        unitName: units.name,
        buyerPoNo: orders.buyerPoNo,
        requestNote: purchaseRequests.note,
        quantity: purchaseRequestItems.quantity,
        quotedQuantity: refs.quotedQuantity,
        orderedQuantity: refs.orderedQuantity,
        receivedQuantity: refs.receivedQuantity,
        status: this.buildLedgerStatus(refs),
        neededDate: purchaseRequests.neededDate,
        note: purchaseRequestItems.note,
        createdAt: purchaseRequests.createdAt,
        supplierName: awardedSupplier.supplierName,
      })
      .from(purchaseRequestItems)
      .innerJoin(
        purchaseRequests,
        eq(purchaseRequests.id, purchaseRequestItems.purchaseRequestId),
      )
      .innerJoin(items, eq(items.id, purchaseRequestItems.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .leftJoin(
        productionOrders,
        eq(productionOrders.id, purchaseRequests.productionOrderId),
      )
      .leftJoin(orders, eq(orders.id, productionOrders.orderId))
      .leftJoin(
        orderedAgg,
        eq(orderedAgg.purchaseRequestItemId, purchaseRequestItems.id),
      )
      .leftJoin(
        receivedAgg,
        eq(receivedAgg.purchaseRequestItemId, purchaseRequestItems.id),
      )
      .leftJoin(
        quotedAgg,
        eq(quotedAgg.purchaseRequestItemId, purchaseRequestItems.id),
      )
      .leftJoin(
        awardedSupplier,
        eq(awardedSupplier.purchaseRequestItemId, purchaseRequestItems.id),
      )
      .where(where)
      .orderBy(desc(purchaseRequests.code), asc(items.code))
      .limit(PurchaseLedgerService.MAX_EXPORT_ROWS);

    const buffer = await buildXlsxBuffer(
      'Sổ cái mua hàng',
      PURCHASE_LEDGER_EXPORT_COLUMNS,
      ledgerLines,
    );
    const fileName = `so-cai-mua-hang-${getFileTimestamp()}.xlsx`;
    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  /** Điều kiện lọc `WHERE` khớp đúng một giá trị `PurchaseLedgerStatus` — mỗi nhánh vừa loại trừ,
   * vừa gộp đủ, cùng thứ tự ưu tiên với CASE tính `status` ở `buildLedgerStatus`. COMPLETED đòi đặt
   * đủ SL đề xuất (`orderedQuantity >= quantity`) rồi mới xét nhận đủ. Đã đặt mà đã có hàng nhập về
   * nhưng chưa COMPLETED (nhận thiếu, hoặc đặt thiếu so với đề xuất) là RECEIVING; chưa nhập gì là
   * ORDERED. */
  private buildStatusCondition(
    refs: LedgerQuantityRefs,
    status: PurchaseLedgerStatus,
  ): SQL {
    switch (status) {
      case PurchaseLedgerStatus.COMPLETED:
        return sql`(${refs.orderedQuantity} >= ${purchaseRequestItems.quantity} and ${refs.receivedQuantity} >= ${refs.orderedQuantity})`;
      case PurchaseLedgerStatus.RECEIVING:
        return sql`(${refs.orderedQuantity} > 0 and ${refs.receivedQuantity} > 0 and not (${refs.orderedQuantity} >= ${purchaseRequestItems.quantity} and ${refs.receivedQuantity} >= ${refs.orderedQuantity}))`;
      case PurchaseLedgerStatus.ORDERED:
        return sql`(${refs.orderedQuantity} > 0 and ${refs.receivedQuantity} = 0)`;
      case PurchaseLedgerStatus.QUOTING:
        return sql`(${refs.orderedQuantity} = 0 and ${refs.quotedQuantity} > 0)`;
      case PurchaseLedgerStatus.WAITING_TO_PURCHASE:
        return sql`(${refs.orderedQuantity} = 0 and ${refs.quotedQuantity} = 0)`;
    }
  }

  /** Dùng chung cho danh sách và file Excel (gộp 2026-12-15, trước đó cố ý tách): hai nơi phải lọc
   * ra cùng một tập dòng. Query gọi hàm này phải join `items` và các subquery truyền vào. */
  private buildLedgerFilters(
    query: ExportPurchaseLedgerReq,
    refs: LedgerQuantityRefs,
    awardedSupplier: ReturnType<typeof awardedSupplierSubquery>,
  ): SQL | undefined {
    const keyword = query.q ? containsPattern(query.q) : undefined;

    return and(
      eq(purchaseRequests.status, PurchaseRequestStatus.APPROVED),
      isNull(purchaseRequestItems.cancelledAt),
      keyword
        ? or(
            unaccentILike(purchaseRequests.code, keyword),
            unaccentILike(items.code, keyword),
            unaccentILike(items.name, keyword),
          )
        : undefined,
      query.purchaseRequestId
        ? eq(purchaseRequests.id, query.purchaseRequestId)
        : undefined,
      query.itemId ? eq(items.id, query.itemId) : undefined,
      query.supplierId
        ? isNotNull(awardedSupplier.purchaseRequestItemId)
        : undefined,
      query.requesterId
        ? eq(purchaseRequests.createdBy, query.requesterId)
        : undefined,
      query.productionOrderId
        ? eq(purchaseRequests.productionOrderId, query.productionOrderId)
        : undefined,
      query.status ? this.buildStatusCondition(refs, query.status) : undefined,
      query.hasRemainingQuotation
        ? sql`${refs.quotedQuantity} < ${purchaseRequestItems.quantity}`
        : undefined,
      query.neededStartDate
        ? gte(purchaseRequests.neededDate, query.neededStartDate)
        : undefined,
      query.neededEndDate
        ? lte(purchaseRequests.neededDate, query.neededEndDate)
        : undefined,
      query.createdStartDate
        ? gte(purchaseRequests.createdAt, startOfVnDay(query.createdStartDate))
        : undefined,
      query.createdEndDate
        ? lt(
            purchaseRequests.createdAt,
            exclusiveEndOfDay(query.createdEndDate),
          )
        : undefined,
    );
  }

  /** Coalesce ba subquery aggregate về 0 — LEFT JOIN không khớp dòng nào thì các cột này null. */
  private buildQuantityRefs(
    orderedAgg: ReturnType<typeof orderedQuantitySubquery>,
    receivedAgg: ReturnType<typeof receivedQuantitySubquery>,
    quotedAgg: ReturnType<typeof quotedQuantitySubquery>,
  ): LedgerQuantityRefs {
    return {
      orderedQuantity:
        sql<number>`coalesce(${orderedAgg.orderedQuantity}, 0)`.mapWith(Number),
      receivedQuantity:
        sql<number>`coalesce(${receivedAgg.receivedQuantity}, 0)`.mapWith(
          Number,
        ),
      quotedQuantity:
        sql<number>`coalesce(${quotedAgg.quotedQuantity}, 0)`.mapWith(Number),
    };
  }

  /** Cùng thứ tự ưu tiên với `buildStatusCondition`, viết dạng CASE để trả trực tiếp giá trị hiển
   * thị — không cần map lại trong JS sau khi đọc. */
  private buildLedgerStatus(
    refs: LedgerQuantityRefs,
  ): SQL<PurchaseLedgerStatus> {
    return sql<PurchaseLedgerStatus>`
      case
        when ${refs.orderedQuantity} >= ${purchaseRequestItems.quantity}
          and ${refs.receivedQuantity} >= ${refs.orderedQuantity}
          then ${PurchaseLedgerStatus.COMPLETED}

        when ${refs.orderedQuantity} > 0 and ${refs.receivedQuantity} > 0
          then ${PurchaseLedgerStatus.RECEIVING}

        when ${refs.orderedQuantity} > 0
          then ${PurchaseLedgerStatus.ORDERED}

        when ${refs.quotedQuantity} > 0
          then ${PurchaseLedgerStatus.QUOTING}

        else ${PurchaseLedgerStatus.WAITING_TO_PURCHASE}
      end
    `.mapWith((value): PurchaseLedgerStatus => value);
  }
}
