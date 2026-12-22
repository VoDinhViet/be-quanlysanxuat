import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import { roundDecimal } from '../../common/utils/decimal.js';
import type { ErrorDetailDto } from '../../common/dto/error-detail.dto.js';
import { buildXlsxBuffer, XLSX_MIME } from '../../common/utils/excel.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database } from '../../database/database.type.js';
import {
  InventoryAdjustmentReason,
  InventoryAdjustmentType,
  inventoryBalances,
  items,
  ItemStatus,
  ItemType,
  StockQualityStatus,
  units,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { InventoryAdjustmentsService } from '../inventory-adjustments/inventory-adjustments.service.js';
import { getInventoryBalancesForUpdate } from '../inventory/item-stock.query.js';
import type { ImportInventorySupplyRowReq } from './schemas/import-inventory-supply-row.req.schema.js';
import type { ImportInventorySupplyReq } from './schemas/import-inventory-supply.req.schema.js';
import {
  INVENTORY_IMPORT_MAX_ROWS,
  INVENTORY_IMPORT_TEMPLATE_COLUMNS,
  INVENTORY_IMPORT_TEMPLATE_NAME,
  parseActualQuantity,
} from './inventory-supply.import.js';
import {
  inventorySupplyImportResSchema,
  type InventorySupplyImportRes,
} from './schemas/inventory-supply-import.res.schema.js';

type ImportCandidateItem = {
  id: string;
  code: string;
  revision: string;
  type: ItemType;
  status: ItemStatus;
  unitId: string;
};

type ResolvedImportRow = {
  importRow: ImportInventorySupplyRowReq;
  item: ImportCandidateItem | null;
  actualQuantity: number | null;
  errors: string[];
};

/** Nhập tồn thực tế vật tư (SUPPLY) từ Excel: số trong file là tồn đúng sau kiểm kê, hệ thống tự
 * sinh phiếu điều chỉnh (PDC, lý do `STOCKTAKE`) cho phần chênh lệch và ghi sổ ngay.
 *
 * Rules:
 * - Web đọc file Excel, BE chỉ nhận các dòng đã tách và tự kiểm lại từng dòng.
 * - Tất cả hoặc không: còn một dòng lỗi thì không ghi sổ dòng nào (`E321`).
 * - Chênh lệch tính trên tồn đã khoá `FOR UPDATE` trong cùng transaction ghi sổ.
 *
 * See `docs/CODEMAPS/inventory.md`. */
@Injectable()
export class InventorySupplyImportService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly inventoryAdjustmentsService: InventoryAdjustmentsService,
  ) {}

  /** File mẫu điền sẵn mọi vật tư đang dùng kèm tồn hiện tại để kho chỉ cần gõ cột "Tồn thực tế". */
  async downloadImportTemplate(): Promise<StreamableFile> {
    const activeSupplies = await this.db
      .select({
        code: items.code,
        revision: items.revision,
        name: items.name,
        unitName: units.name,
        balanceQuantity: inventoryBalances.quantity,
      })
      .from(items)
      .innerJoin(units, eq(units.id, items.unitId))
      .leftJoin(
        inventoryBalances,
        and(
          eq(inventoryBalances.itemId, items.id),
          eq(inventoryBalances.qualityStatus, StockQualityStatus.OK),
        ),
      )
      .where(
        and(
          isNull(items.deletedAt),
          eq(items.status, ItemStatus.ACTIVE),
          eq(items.type, ItemType.SUPPLY),
        ),
      )
      .orderBy(asc(items.code), asc(items.revision));

    const buffer = await buildXlsxBuffer(
      'Tồn kho vật tư',
      INVENTORY_IMPORT_TEMPLATE_COLUMNS,
      activeSupplies.map((supply) => ({
        ...supply,
        onHand: supply.balanceQuantity ?? 0,
      })),
    );

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${INVENTORY_IMPORT_TEMPLATE_NAME}"`,
    });
  }

  /** Mọi delta bằng 0 (kiểm kê khớp sổ) là kết quả hợp lệ: trả `documents` rỗng, không sinh phiếu. */
  async importStock(
    body: ImportInventorySupplyReq,
    userId: string,
  ): Promise<InventorySupplyImportRes> {
    const resolvedRows = await this.resolveRows(body.rows);
    this.ensureNoRowErrors(resolvedRows);

    // Khoá theo thứ tự `itemId` để hai lượt nhập chạy cùng lúc không chờ chéo nhau. Phiếu nhập/xuất
    // khoá theo thứ tự dòng phiếu nên vẫn có thể deadlock với chúng (Postgres huỷ một bên, thử lại).
    const stockTargets = resolvedRows
      .flatMap(({ item, actualQuantity, importRow }) =>
        item && actualQuantity !== null
          ? [
              {
                itemId: item.id,
                unitId: item.unitId,
                actualQuantity,
                note: importRow.note,
              },
            ]
          : [],
      )
      .sort((left, right) => (left.itemId < right.itemId ? -1 : 1));
    const itemIds = stockTargets.map((target) => target.itemId);

    const importResult = await this.db.transaction(async (tx) => {
      // Tạo sẵn dòng tồn 0 cho vật tư chưa từng phát sinh kho để `FOR UPDATE` bên dưới khoá được.
      await tx
        .insert(inventoryBalances)
        .values(itemIds.map((itemId) => ({ itemId, quantity: 0 })))
        .onConflictDoNothing({
          target: [inventoryBalances.itemId, inventoryBalances.qualityStatus],
        });

      // Vật tư chỉ có ngăn OK, nên chỉ cần đọc các dòng OK trong số dòng đã khoá.
      const lockedBalances = await getInventoryBalancesForUpdate(tx, itemIds);
      const onHandByItemId = new Map(
        lockedBalances
          .filter((balance) => balance.qualityStatus === StockQualityStatus.OK)
          .map((balance) => [balance.itemId, balance.quantity]),
      );

      const stockChanges = stockTargets.map((target) => ({
        itemId: target.itemId,
        unitId: target.unitId,
        note: target.note,
        delta: roundDecimal(
          target.actualQuantity - (onHandByItemId.get(target.itemId) ?? 0),
        ),
      }));
      const adjustmentGroups = [
        {
          adjustmentType: InventoryAdjustmentType.INCREASE,
          lines: stockChanges.filter((change) => change.delta > 0),
        },
        {
          adjustmentType: InventoryAdjustmentType.DECREASE,
          lines: stockChanges.filter((change) => change.delta < 0),
        },
      ].filter(({ lines }) => lines.length > 0);

      const documents: InventorySupplyImportRes['documents'] = [];
      for (const { adjustmentType, lines } of adjustmentGroups) {
        const adjustment =
          await this.inventoryAdjustmentsService.createPostedAdjustment(
            tx,
            {
              adjustmentType,
              reason: InventoryAdjustmentReason.STOCKTAKE,
              adjustmentDate: body.adjustmentDate,
              note: body.note ?? null,
              lines: lines.map((change) => ({
                itemId: change.itemId,
                unitId: change.unitId,
                quantity: Math.abs(change.delta),
                note: change.note,
              })),
            },
            userId,
          );
        documents.push({
          ...adjustment,
          adjustmentType,
          itemCount: lines.length,
        });
      }

      return {
        documents,
        unchangedCount: stockChanges.filter((change) => change.delta === 0)
          .length,
      };
    });

    return inventorySupplyImportResSchema.parse(importResult);
  }

  /** Tra item theo mã cho mọi dòng rồi kiểm từng dòng, gom lỗi thay vì dừng ở lỗi đầu tiên. */
  private async resolveRows(
    importRows: ImportInventorySupplyRowReq[],
  ): Promise<ResolvedImportRow[]> {
    if (importRows.length > INVENTORY_IMPORT_MAX_ROWS) {
      throw new AppException(
        ErrorCode.E321,
        HttpStatus.UNPROCESSABLE_ENTITY,
        `Tối đa ${INVENTORY_IMPORT_MAX_ROWS} dòng mỗi lần nhập`,
      );
    }

    const itemCodes = [
      ...new Set(
        importRows.flatMap((importRow) => importRow.itemCode?.trim() || []),
      ),
    ];
    const candidateItems = itemCodes.length
      ? await this.db
          .select({
            id: items.id,
            code: items.code,
            revision: items.revision,
            type: items.type,
            status: items.status,
            unitId: items.unitId,
          })
          .from(items)
          .where(and(isNull(items.deletedAt), inArray(items.code, itemCodes)))
      : [];

    const candidatesByCode = new Map<string, ImportCandidateItem[]>();
    for (const item of candidateItems) {
      candidatesByCode.set(item.code, [
        ...(candidatesByCode.get(item.code) ?? []),
        item,
      ]);
    }

    const firstRowByItemId = new Map<string, number>();
    return importRows.map((importRow) => {
      const errors: string[] = [];
      const item = this.matchItem(importRow, candidatesByCode, errors);
      const actualQuantity = parseActualQuantity(importRow.actualQuantity);
      if (actualQuantity === null) {
        errors.push('Tồn thực tế phải là số không âm, tối đa 4 số lẻ');
      }

      const firstRow = item ? firstRowByItemId.get(item.id) : undefined;
      if (firstRow !== undefined) {
        errors.push(`Trùng vật tư với dòng ${firstRow}`);
      } else if (item) {
        firstRowByItemId.set(item.id, importRow.rowNumber);
      }

      return { importRow, item, actualQuantity, errors };
    });
  }

  /** Bỏ trống phiên bản chỉ hợp lệ khi mã có đúng một bản chưa xoá. Vẫn trả item khi nó không phải
   * vật tư hoặc đã ngừng dùng để vẫn bắt được dòng trùng. */
  private matchItem(
    importRow: ImportInventorySupplyRowReq,
    candidatesByCode: Map<string, ImportCandidateItem[]>,
    errors: string[],
  ): ImportCandidateItem | null {
    const itemCode = importRow.itemCode?.trim();
    if (!itemCode) {
      errors.push('Thiếu mã vật tư');
      return null;
    }

    const candidates = candidatesByCode.get(itemCode) ?? [];
    const revision = importRow.revision?.trim();
    if (candidates.length === 0) {
      errors.push('Mã vật tư không tồn tại');
      return null;
    }
    if (!revision && candidates.length > 1) {
      errors.push('Mã có nhiều phiên bản, cần ghi rõ phiên bản');
      return null;
    }

    const item = revision
      ? candidates.find((candidate) => candidate.revision === revision)
      : candidates[0];
    if (!item) {
      errors.push(`Không có phiên bản ${revision}`);
      return null;
    }

    if (item.type !== ItemType.SUPPLY) errors.push('Không phải vật tư');
    if (item.status !== ItemStatus.ACTIVE) {
      errors.push('Vật tư đã ngừng sử dụng');
    }
    return item;
  }

  private ensureNoRowErrors(resolvedRows: ResolvedImportRow[]): void {
    const rowErrors: ErrorDetailDto[] = resolvedRows.flatMap(
      ({ importRow, errors }) =>
        errors.map((message) => ({
          property: `Dòng ${importRow.rowNumber}`,
          code: 'invalid',
          message,
        })),
    );
    if (rowErrors.length === 0) return;

    const invalidRowCount = resolvedRows.filter(
      ({ errors }) => errors.length > 0,
    ).length;
    throw new AppException(
      ErrorCode.E321,
      HttpStatus.UNPROCESSABLE_ENTITY,
      `File có ${invalidRowCount} dòng lỗi, chưa ghi sổ dòng nào`,
      rowErrors,
    );
  }
}
