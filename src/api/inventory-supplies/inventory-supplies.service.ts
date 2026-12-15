import { HttpStatus, Inject, Injectable, StreamableFile } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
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
import {
  buildXlsxBuffer,
  ensureExportWithinLimit,
  EXPORT_ROW_LIMIT,
  XLSX_MIME,
} from '../../common/utils/excel.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { getFileTimestamp } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import type { Database } from '../../database/database.type.js';
import {
  files,
  itemCategories,
  items,
  ItemStatus,
  ItemType,
  suppliers,
  units,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  heldRequisitionLinesSubquery,
  remainingBomDemandByItemSubquery,
  requisitionHeldQuantityByItemSubquery,
} from '../inventory-requisitions/inventory-requisitions.query.js';
import { stockSqlFragments } from '../inventory/available-quantity.query.js';
import {
  balanceByItemSubquery,
  stockStatusCondition,
} from '../inventory/inventory.query.js';
import { ExportInventorySuppliesReqDto } from './dto/export-inventory-supplies.req.dto.js';
import { GetInventorySuppliesReqDto } from './dto/get-inventory-supplies.req.dto.js';
import { GetHeldRequisitionsReqDto } from './dto/get-held-requisitions.req.dto.js';
import { HeldRequisitionResDto } from './dto/held-requisition.res.dto.js';
import { HeldRequisitionsResDto } from './dto/held-requisitions.res.dto.js';
import { InventorySupplyResDto } from './dto/inventory-supply.res.dto.js';
import { INVENTORY_SUPPLY_EXPORT_COLUMNS } from './inventory-supplies.export.js';

/** Tồn kho vật tư (SUPPLY). Thành phẩm FG nằm ở `inventory-products`, hai nhánh không đọc chéo
 * nhau (`docs/CODEMAPS/inventory.md`). Chưa có sổ cái/thẻ kho riêng cho SUPPLY. */
@Injectable()
export class InventorySuppliesService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  /** Liệt kê mọi vật tư ACTIVE, kể cả chưa từng phát sinh kho. Filter `status` là giá trị tính nên
   * toàn bộ join + tính toán phải nằm trong một `.select()` duy nhất. */
  async getInventorySupplies(
    reqDto: GetInventorySuppliesReqDto,
  ): Promise<OffsetPaginatedDto<InventorySupplyResDto>> {
    const stock = balanceByItemSubquery(this.db, reqDto.asOfDate);
    const requisitionHeld = requisitionHeldQuantityByItemSubquery(this.db);
    const bomRemaining = remainingBomDemandByItemSubquery(this.db);
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;

    const { onHandSql, reservedSql, bomDemandSql, availableSql } =
      stockSqlFragments(stock, requisitionHeld, bomRemaining);

    const where = and(
      isNull(items.deletedAt),
      eq(items.status, ItemStatus.ACTIVE),
      eq(items.type, ItemType.SUPPLY),
      keyword
        ? or(
            unaccentILike(items.code, keyword),
            unaccentILike(items.name, keyword),
          )
        : undefined,
      reqDto.supplierId ? eq(items.supplierId, reqDto.supplierId) : undefined,
      reqDto.itemCategoryId
        ? eq(items.itemCategoryId, reqDto.itemCategoryId)
        : undefined,
      reqDto.status
        ? stockStatusCondition(availableSql, reqDto.status)
        : undefined,
    );

    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: items.id,
          code: items.code,
          name: items.name,
          unit: getTableColumns(units),
          itemCategory: getTableColumns(itemCategories),
          supplier: getTableColumns(suppliers),
          image: getTableColumns(files),
          minStock: items.minStock,
          onHand: onHandSql().mapWith(Number).as('on_hand'),
          reserved: reservedSql().mapWith(Number).as('reserved'),
          bomDemand: bomDemandSql().mapWith(Number).as('bom_demand'),
          available: availableSql().mapWith(Number).as('available'),
        })
        .from(items)
        .innerJoin(units, eq(units.id, items.unitId))
        .leftJoin(itemCategories, eq(itemCategories.id, items.itemCategoryId))
        .leftJoin(suppliers, eq(suppliers.id, items.supplierId))
        .leftJoin(files, eq(files.id, items.imageFileId))
        .leftJoin(stock, eq(stock.itemId, items.id))
        .leftJoin(requisitionHeld, eq(requisitionHeld.itemId, items.id))
        .leftJoin(bomRemaining, eq(bomRemaining.itemId, items.id))
        .where(where)
        .orderBy(asc(items.code))
        .limit(reqDto.limit)
        .offset(reqDto.offset),
      this.db
        .select({ total: count() })
        .from(items)
        .leftJoin(stock, eq(stock.itemId, items.id))
        .leftJoin(requisitionHeld, eq(requisitionHeld.itemId, items.id))
        .leftJoin(bomRemaining, eq(bomRemaining.itemId, items.id))
        .where(where),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(InventorySupplyResDto, rows, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, reqDto),
    );
  }

  /** Dùng chung `stockSqlFragments` với `getInventorySupplies` để số tồn trong file khớp màn hình. */
  async exportInventorySupplies(
    reqDto: ExportInventorySuppliesReqDto,
  ): Promise<StreamableFile> {
    const stock = balanceByItemSubquery(this.db, reqDto.asOfDate);
    const requisitionHeld = requisitionHeldQuantityByItemSubquery(this.db);
    const bomRemaining = remainingBomDemandByItemSubquery(this.db);
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;

    const { onHandSql, reservedSql, bomDemandSql, availableSql } =
      stockSqlFragments(stock, requisitionHeld, bomRemaining);

    const where = and(
      isNull(items.deletedAt),
      eq(items.status, ItemStatus.ACTIVE),
      eq(items.type, ItemType.SUPPLY),
      keyword
        ? or(
            unaccentILike(items.code, keyword),
            unaccentILike(items.name, keyword),
          )
        : undefined,
      reqDto.supplierId ? eq(items.supplierId, reqDto.supplierId) : undefined,
      reqDto.itemCategoryId
        ? eq(items.itemCategoryId, reqDto.itemCategoryId)
        : undefined,
      reqDto.status
        ? stockStatusCondition(availableSql, reqDto.status)
        : undefined,
    );

    const inventorySupplyExports = await this.db
      .select({
        code: items.code,
        name: items.name,
        unitName: units.name,
        minStock: items.minStock,
        onHand: onHandSql().mapWith(Number).as('on_hand'),
        reserved: reservedSql().mapWith(Number).as('reserved'),
        bomDemand: bomDemandSql().mapWith(Number).as('bom_demand'),
        available: availableSql().mapWith(Number).as('available'),
      })
      .from(items)
      .innerJoin(units, eq(units.id, items.unitId))
      .leftJoin(stock, eq(stock.itemId, items.id))
      .leftJoin(requisitionHeld, eq(requisitionHeld.itemId, items.id))
      .leftJoin(bomRemaining, eq(bomRemaining.itemId, items.id))
      .where(where)
      .orderBy(asc(items.code))
      .limit(EXPORT_ROW_LIMIT + 1);
    ensureExportWithinLimit(inventorySupplyExports.length);

    const buffer = await buildXlsxBuffer(
      'Tồn kho vật tư',
      INVENTORY_SUPPLY_EXPORT_COLUMNS,
      inventorySupplyExports,
    );

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="inventory-supplies-${getFileTimestamp()}.xlsx"`,
    });
  }

  /** Luật "phiếu nào đang giữ" nằm ở `heldRequisitionLinesSubquery`, cùng hằng với số "Đã giữ" của
   * `getInventorySupplies`. */
  async getHeldRequisitions(
    itemId: string,
    reqDto: GetHeldRequisitionsReqDto,
  ): Promise<HeldRequisitionsResDto> {
    await this.ensureSupplyItemExists(itemId);

    const heldLines = heldRequisitionLinesSubquery(this.db, {
      itemId,
      keyword: reqDto.q ? containsPattern(reqDto.q) : undefined,
      departmentId: reqDto.departmentId,
      type: reqDto.type,
    });

    const [heldRequisitions, [heldTotals]] = await Promise.all([
      this.db
        .select()
        .from(heldLines)
        .orderBy(desc(heldLines.approvedAt), asc(heldLines.code))
        .limit(reqDto.limit)
        .offset(reqDto.offset),
      this.db
        .select({
          total: count(),
          totalQuantity:
            sql<number>`coalesce(sum(${heldLines.quantity}), 0)`.mapWith(
              Number,
            ),
        })
        .from(heldLines),
    ]);

    return new HeldRequisitionsResDto(
      plainToInstance(HeldRequisitionResDto, heldRequisitions, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(heldTotals.total, reqDto),
      heldTotals.totalQuantity,
    );
  }

  private async ensureSupplyItemExists(itemId: string): Promise<void> {
    const [supplyItem] = await this.db
      .select({ id: items.id })
      .from(items)
      .where(
        and(
          eq(items.id, itemId),
          isNull(items.deletedAt),
          eq(items.type, ItemType.SUPPLY),
        ),
      )
      .limit(1);

    if (!supplyItem) {
      throw new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND);
    }
  }
}
