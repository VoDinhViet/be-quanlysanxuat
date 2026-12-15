import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { and, count, eq, gte, lt } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { hasFields } from '../../common/utils/object.js';
import { vnToday, vnZone } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  InventoryAdjustmentReason,
  InventoryAdjustmentType,
  InventoryDocumentStatus,
  InventoryReferenceType,
  InventoryTransactionType,
  inventoryAdjustmentItems,
  inventoryAdjustments,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { CreateInventoryAdjustmentReqDto } from './dto/create-inventory-adjustment.req.dto.js';
import { GetInventoryAdjustmentsReqDto } from './dto/get-inventory-adjustments.req.dto.js';
import { InventoryAdjustmentItemReqDto } from './dto/inventory-adjustment-item.req.dto.js';
import { InventoryAdjustmentResDto } from './dto/inventory-adjustment.res.dto.js';
import { PageInventoryAdjustmentResDto } from './dto/page-inventory-adjustment.res.dto.js';
import { UpdateInventoryAdjustmentReqDto } from './dto/update-inventory-adjustment.req.dto.js';

const adjustmentTypeTransactionType: Record<
  InventoryAdjustmentType,
  InventoryTransactionType
> = {
  [InventoryAdjustmentType.INCREASE]: InventoryTransactionType.ADJUSTMENT_IN,
  [InventoryAdjustmentType.DECREASE]: InventoryTransactionType.ADJUSTMENT_OUT,
};

type AdjustmentLine = { itemId: string; quantity: number };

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
    signedQuantity: sign * line.quantity,
    type,
  }));
}

@Injectable()
export class InventoryAdjustmentsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly inventoryPostingService: InventoryPostingService,
  ) {}

  async getInventoryAdjustments(
    reqDto: GetInventoryAdjustmentsReqDto,
  ): Promise<OffsetPaginatedDto<PageInventoryAdjustmentResDto>> {
    const filtersOf = (table: typeof inventoryAdjustments) =>
      and(
        reqDto.adjustmentType
          ? eq(table.adjustmentType, reqDto.adjustmentType)
          : undefined,
        reqDto.reason ? eq(table.reason, reqDto.reason) : undefined,
        reqDto.status ? eq(table.status, reqDto.status) : undefined,
        reqDto.startDate
          ? gte(table.adjustmentDate, reqDto.startDate)
          : undefined,
        // Exclusive next-day boundary — `endDate` parses to midnight UTC, `lte` would drop same-day rows.
        reqDto.endDate
          ? lt(
              table.adjustmentDate,
              new Date(reqDto.endDate.getTime() + 24 * 60 * 60 * 1000),
            )
          : undefined,
      );

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.inventoryAdjustments.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: reqDto.limit,
        offset: reqDto.offset,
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
      plainToInstance(PageInventoryAdjustmentResDto, entities, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, reqDto),
    );
  }

  async getInventoryAdjustment(
    adjustmentId: string,
  ): Promise<InventoryAdjustmentResDto> {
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

    return plainToInstance(InventoryAdjustmentResDto, inventoryAdjustment, {
      excludeExtraneousValues: true,
    });
  }

  async createInventoryAdjustment(
    reqDto: CreateInventoryAdjustmentReqDto,
    userId: string,
  ): Promise<void> {
    const baseUnitByItemId = await this.ensureItemsValid(reqDto.items);

    const { items: itemsToCreate, ...adjustmentFields } = reqDto;

    await this.db.transaction(async (tx) => {
      const year = vnZone(reqDto.adjustmentDate).getFullYear();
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
    reqDto: UpdateInventoryAdjustmentReqDto,
  ): Promise<void> {
    await this.ensureAdjustmentDraft(adjustmentId);

    const baseUnitByItemId = await this.ensureItemsValid(reqDto.items);

    const { items: itemsToReplace, ...adjustmentFields } = reqDto;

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
    itemsToCreate: InventoryAdjustmentItemReqDto[],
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
    itemsToReplace: InventoryAdjustmentItemReqDto[],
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

  /** Không trùng `itemId` trong cùng payload (`E261`), mọi item tồn tại (`E100`). Trả về
   * `itemId → unitId gốc` để mặc định `unitId` hiển thị khi payload không gửi, cùng khuôn
   * `InventoryIssuesService.ensureItemsValid`. */
  private async ensureItemsValid(
    itemsToValidate: InventoryAdjustmentItemReqDto[],
  ): Promise<Map<string, string>> {
    const itemIds = itemsToValidate.map((item) => item.itemId);

    if (new Set(itemIds).size !== itemIds.length) {
      throw new AppException(ErrorCode.E261, HttpStatus.CONFLICT);
    }

    const found = await this.db.query.items.findMany({
      columns: { id: true, unitId: true },
      where: { id: { in: itemIds }, deletedAt: { isNull: true } },
    });

    if (found.length !== itemIds.length) {
      throw new AppException(ErrorCode.E100, HttpStatus.NOT_FOUND);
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
