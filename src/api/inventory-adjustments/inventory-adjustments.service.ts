import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, eq, gte, lt } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { hasFields } from '../../common/utils/object.js';
import { vnToday, vnZone } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  InventoryAdjustmentReason,
  InventoryAdjustmentType,
  InventoryDocumentStatus,
  InventoryReferenceType,
  InventoryTransactionType,
  ItemType,
  inventoryAdjustmentItems,
  inventoryAdjustments,
  StockQualityStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import type { CreateInventoryAdjustmentReq } from './schemas/create-inventory-adjustment.req.schema.js';
import type { GetInventoryAdjustmentsReq } from './schemas/get-inventory-adjustments.req.schema.js';
import type { InventoryAdjustmentItemReq } from './schemas/inventory-adjustment-item.req.schema.js';
import type { UpdateInventoryAdjustmentReq } from './schemas/update-inventory-adjustment.req.schema.js';
import { z } from 'zod';
import {
  inventoryAdjustmentResSchema,
  type InventoryAdjustmentRes,
} from './schemas/inventory-adjustment.res.schema.js';
import {
  pageInventoryAdjustmentResSchema,
  type PageInventoryAdjustmentRes,
} from './schemas/page-inventory-adjustment.res.schema.js';

const adjustmentTypeTransactionType: Record<
  InventoryAdjustmentType,
  InventoryTransactionType
> = {
  [InventoryAdjustmentType.INCREASE]: InventoryTransactionType.ADJUSTMENT_IN,
  [InventoryAdjustmentType.DECREASE]: InventoryTransactionType.ADJUSTMENT_OUT,
};

type AdjustmentLine = {
  itemId: string;
  quantity: number;
  qualityStatus?: StockQualityStatus;
};

export type PostedAdjustmentInput = {
  adjustmentType: InventoryAdjustmentType;
  reason: InventoryAdjustmentReason;
  adjustmentDate: Date;
  note: string | null;
  lines: (AdjustmentLine & { unitId: string; note?: string })[];
};

/** Số lượng dòng phiếu luôn dương; dấu bút toán suy từ `adjustmentType` của header. */
function toPostingLines(
  adjustmentType: InventoryAdjustmentType,
  lines: AdjustmentLine[],
) {
  const sign = adjustmentType === InventoryAdjustmentType.INCREASE ? 1 : -1;
  const type = adjustmentTypeTransactionType[adjustmentType];

  return lines.map((line) => ({
    itemId: line.itemId,
    qualityStatus: line.qualityStatus,
    signedQuantity: sign * line.quantity,
    type,
  }));
}

@Injectable()
export class InventoryAdjustmentsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly inventoryPostingService: InventoryPostingService,
  ) {}

  async getInventoryAdjustments(
    query: GetInventoryAdjustmentsReq,
  ): Promise<OffsetPaginatedDto<PageInventoryAdjustmentRes>> {
    const filtersOf = (table: typeof inventoryAdjustments) =>
      and(
        query.adjustmentType
          ? eq(table.adjustmentType, query.adjustmentType)
          : undefined,
        query.reason ? eq(table.reason, query.reason) : undefined,
        query.status ? eq(table.status, query.status) : undefined,
        query.startDate
          ? gte(table.adjustmentDate, query.startDate)
          : undefined,
        // Exclusive next-day boundary — `endDate` parses to midnight UTC, `lte` would drop same-day rows.
        query.endDate
          ? lt(
              table.adjustmentDate,
              new Date(query.endDate.getTime() + 24 * 60 * 60 * 1000),
            )
          : undefined,
      );

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.inventoryAdjustments.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: query.limit,
        offset: getOffset(query),
        orderBy: { adjustmentDate: 'desc', createdAt: 'desc' },
        with: {
          items: { with: { item: true, unit: true } },
          creatorBy: true,
        },
      }),
      this.db
        .select({ total: count() })
        .from(inventoryAdjustments)
        .where(filtersOf(inventoryAdjustments)),
    ]);

    return new OffsetPaginatedDto(
      z.array(pageInventoryAdjustmentResSchema).parse(entities),
      new OffsetPaginationDto(total, query),
    );
  }

  async getInventoryAdjustment(
    adjustmentId: string,
  ): Promise<InventoryAdjustmentRes> {
    const inventoryAdjustment =
      await this.db.query.inventoryAdjustments.findFirst({
        where: { id: adjustmentId },
        with: {
          items: { with: { item: true, unit: true } },
          posterBy: true,
          creatorBy: true,
        },
      });

    if (!inventoryAdjustment) {
      throw new AppException(ErrorCode.E096, HttpStatus.NOT_FOUND);
    }

    return inventoryAdjustmentResSchema.parse(inventoryAdjustment);
  }

  async createInventoryAdjustment(
    body: CreateInventoryAdjustmentReq,
    userId: string,
  ): Promise<void> {
    const baseUnitByItemId = await this.ensureItemsValid(body.items);

    const { items: itemsToCreate, ...adjustmentFields } = body;

    await this.db.transaction(async (tx) => {
      const year = vnZone(body.adjustmentDate).getFullYear();
      const code = await generateDocumentCode(
        tx,
        DocumentType.INVENTORY_ADJUSTMENT,
        year,
      );

      const [inventoryAdjustment] = await tx
        .insert(inventoryAdjustments)
        .values({ ...adjustmentFields, code, createdBy: userId })
        .returning();

      await this.createAdjustmentItems(
        tx,
        inventoryAdjustment.id,
        itemsToCreate,
        baseUnitByItemId,
      );
    });
  }

  async updateInventoryAdjustment(
    adjustmentId: string,
    body: UpdateInventoryAdjustmentReq,
  ): Promise<void> {
    await this.ensureAdjustmentDraft(adjustmentId);

    const baseUnitByItemId = await this.ensureItemsValid(body.items);

    const { items: itemsToReplace, ...adjustmentFields } = body;

    await this.db.transaction(async (tx) => {
      // Khoá phiếu rồi kiểm lại: phiếu vừa được ghi sổ giữa hai bước thì không được thay dòng.
      const lockedAdjustment = await this.getInventoryAdjustmentForUpdate(
        tx,
        adjustmentId,
      );
      if (lockedAdjustment.status !== InventoryDocumentStatus.DRAFT) {
        throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
      }

      // Body chỉ có `items` thì không còn cột nào để set.
      if (hasFields(adjustmentFields)) {
        await tx
          .update(inventoryAdjustments)
          .set(adjustmentFields)
          .where(eq(inventoryAdjustments.id, adjustmentId));
      }

      await this.replaceAdjustmentItems(
        tx,
        adjustmentId,
        itemsToReplace,
        baseUnitByItemId,
      );
    });
  }

  async deleteInventoryAdjustment(adjustmentId: string): Promise<void> {
    await this.ensureAdjustmentDraft(adjustmentId);

    // Điều kiện trạng thái nằm trong chính câu DELETE: phiếu vừa được ghi sổ giữa hai bước thì
    // không bị xoá.
    const deletedAdjustments = await this.db
      .delete(inventoryAdjustments)
      .where(
        and(
          eq(inventoryAdjustments.id, adjustmentId),
          eq(inventoryAdjustments.status, InventoryDocumentStatus.DRAFT),
        ),
      )
      .returning({ id: inventoryAdjustments.id });
    if (!deletedAdjustments.length) {
      throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
    }
  }

  /** `DRAFT → POSTED` — sinh bút toán + cập nhật tồn qua `InventoryPostingService`, sau đó phiếu
   * bất biến. Phiếu rỗng dòng báo `E151`, dùng lại mã của `inventory_receipts confirm` vì phiếu
   * điều chỉnh không có bước `confirm` riêng. Xem `docs/CODEMAPS/inventory.md`. */
  async postInventoryAdjustment(
    adjustmentId: string,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const inventoryAdjustment = await this.getInventoryAdjustmentForUpdate(
        tx,
        adjustmentId,
      );

      if (inventoryAdjustment.status !== InventoryDocumentStatus.DRAFT) {
        throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
      }

      const itemsToPost = await tx.query.inventoryAdjustmentItems.findMany({
        where: { adjustmentId },
      });

      if (!itemsToPost.length) {
        throw new AppException(ErrorCode.E151, HttpStatus.BAD_REQUEST);
      }

      await this.inventoryPostingService.postDocument(tx, {
        referenceType: InventoryReferenceType.INVENTORY_ADJUSTMENT,
        referenceId: adjustmentId,
        transactionDate: inventoryAdjustment.adjustmentDate,
        createdBy: userId,
        lines: toPostingLines(inventoryAdjustment.adjustmentType, itemsToPost),
      });

      await tx
        .update(inventoryAdjustments)
        .set({
          status: InventoryDocumentStatus.POSTED,
          postedBy: userId,
          postedAt: new Date(),
        })
        .where(eq(inventoryAdjustments.id, adjustmentId));
    });
  }

  /** Tạo phiếu đã `POSTED` ngay trong transaction của nơi gọi, bỏ qua bước `DRAFT` — dùng cho nhập
   * tồn kho từ Excel, nơi người dùng đã xem trước chênh lệch. Nơi gọi tự kiểm item và khoá tồn. */
  async createPostedAdjustment(
    tx: DbTransaction,
    input: PostedAdjustmentInput,
    userId: string,
  ): Promise<{ id: string; code: string }> {
    const { lines, ...adjustmentFields } = input;
    const year = vnZone(input.adjustmentDate).getFullYear();
    const code = await generateDocumentCode(
      tx,
      DocumentType.INVENTORY_ADJUSTMENT,
      year,
    );

    const [inventoryAdjustment] = await tx
      .insert(inventoryAdjustments)
      .values({
        ...adjustmentFields,
        code,
        status: InventoryDocumentStatus.POSTED,
        createdBy: userId,
        postedBy: userId,
        postedAt: new Date(),
      })
      .returning({
        id: inventoryAdjustments.id,
        code: inventoryAdjustments.code,
      });

    await tx.insert(inventoryAdjustmentItems).values(
      lines.map((line) => ({
        ...line,
        adjustmentId: inventoryAdjustment.id,
      })),
    );

    await this.inventoryPostingService.postDocument(tx, {
      referenceType: InventoryReferenceType.INVENTORY_ADJUSTMENT,
      referenceId: inventoryAdjustment.id,
      transactionDate: input.adjustmentDate,
      createdBy: userId,
      lines: toPostingLines(input.adjustmentType, lines),
    });

    return inventoryAdjustment;
  }

  /** `DRAFT`/`POSTED → CANCELLED`. Từ `POSTED` thì đảo bút toán trước (`reverseDocument`). */
  async cancelInventoryAdjustment(
    adjustmentId: string,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const inventoryAdjustment = await this.getInventoryAdjustmentForUpdate(
        tx,
        adjustmentId,
      );

      if (inventoryAdjustment.status === InventoryDocumentStatus.CANCELLED) {
        throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
      }

      if (inventoryAdjustment.status === InventoryDocumentStatus.POSTED) {
        await this.inventoryPostingService.reverseDocument(tx, {
          referenceType: InventoryReferenceType.INVENTORY_ADJUSTMENT,
          referenceId: adjustmentId,
          transactionDate: vnToday(),
          createdBy: userId,
        });
      }

      await tx
        .update(inventoryAdjustments)
        .set({ status: InventoryDocumentStatus.CANCELLED })
        .where(eq(inventoryAdjustments.id, adjustmentId));
    });
  }

  private async createAdjustmentItems(
    tx: DbTransaction,
    adjustmentId: string,
    itemsToCreate: InventoryAdjustmentItemReq[],
    baseUnitByItemId: Map<string, string>,
  ): Promise<void> {
    await tx.insert(inventoryAdjustmentItems).values(
      itemsToCreate.map((item) => ({
        ...item,
        adjustmentId,
        unitId: item.unitId ?? baseUnitByItemId.get(item.itemId)!,
      })),
    );
  }

  private async replaceAdjustmentItems(
    tx: DbTransaction,
    adjustmentId: string,
    itemsToReplace: InventoryAdjustmentItemReq[],
    baseUnitByItemId: Map<string, string>,
  ): Promise<void> {
    await tx
      .delete(inventoryAdjustmentItems)
      .where(eq(inventoryAdjustmentItems.adjustmentId, adjustmentId));

    await this.createAdjustmentItems(
      tx,
      adjustmentId,
      itemsToReplace,
      baseUnitByItemId,
    );
  }

  /** Không trùng `itemId` + ngăn tồn trong cùng payload (`E261`), mọi item tồn tại (`E100`), ngăn NG
   * chỉ cho thành phẩm (`E383`). Trả về
   * `itemId → unitId gốc` để mặc định `unitId` hiển thị khi payload không gửi, cùng khuôn
   * `InventoryIssuesService.ensureItemsValid`. */
  private async ensureItemsValid(
    itemsToValidate: InventoryAdjustmentItemReq[],
  ): Promise<Map<string, string>> {
    const lineKeys = itemsToValidate.map(
      (item) => `${item.itemId}:${item.qualityStatus}`,
    );
    if (new Set(lineKeys).size !== lineKeys.length) {
      throw new AppException(ErrorCode.E261, HttpStatus.CONFLICT);
    }

    const itemIds = [...new Set(itemsToValidate.map((item) => item.itemId))];

    const found = await this.db.query.items.findMany({
      columns: { id: true, unitId: true, type: true },
      where: { id: { in: itemIds }, deletedAt: { isNull: true } },
    });

    if (found.length !== itemIds.length) {
      throw new AppException(ErrorCode.E100, HttpStatus.NOT_FOUND);
    }

    const supplyIds = new Set(
      found.filter((item) => item.type !== ItemType.FG).map((item) => item.id),
    );
    const hasNgSupply = itemsToValidate.some(
      (item) =>
        item.qualityStatus === StockQualityStatus.NG &&
        supplyIds.has(item.itemId),
    );
    if (hasNgSupply) {
      throw new AppException(ErrorCode.E383, HttpStatus.BAD_REQUEST);
    }

    return new Map(found.map((item) => [item.id, item.unitId]));
  }

  /** Khoá phiếu (`FOR UPDATE`) rồi trả về — chỉ gọi bên trong transaction, cùng khuôn
   * `InventoryIssuesService.getInventoryIssueForUpdate`. */
  private async getInventoryAdjustmentForUpdate(
    tx: DbTransaction,
    adjustmentId: string,
  ) {
    const [inventoryAdjustment] = await tx
      .select()
      .from(inventoryAdjustments)
      .where(eq(inventoryAdjustments.id, adjustmentId))
      .for('update');

    if (!inventoryAdjustment) {
      throw new AppException(ErrorCode.E096, HttpStatus.NOT_FOUND);
    }

    return inventoryAdjustment;
  }

  private async ensureAdjustmentExists(adjustmentId: string) {
    const existing = await this.db.query.inventoryAdjustments.findFirst({
      where: { id: adjustmentId },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E096, HttpStatus.NOT_FOUND);
    }

    return existing;
  }

  private async ensureAdjustmentDraft(adjustmentId: string) {
    const inventoryAdjustment = await this.ensureAdjustmentExists(adjustmentId);

    if (inventoryAdjustment.status !== InventoryDocumentStatus.DRAFT) {
      throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
    }

    return inventoryAdjustment;
  }
}
