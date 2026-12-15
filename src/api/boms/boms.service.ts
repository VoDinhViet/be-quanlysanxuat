import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import {
  asc,
  eq,
  and,
  getTableColumns,
  inArray,
  isNull,
  sql,
} from 'drizzle-orm';

import { groupBy } from '../../common/utils/array.js';
import { hasFields } from '../../common/utils/object.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  bomItems,
  bomOperations,
  boms,
  BomType,
  files,
  ItemOperationLogAction,
  itemOperationLogs,
  items,
  ItemType,
  operations,
  units,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { FilesService } from '../files/files.service.js';
import { UnitsService } from '../units/units.service.js';
import { BomOperationResDto } from '../bom-operations/dto/bom-operation.res.dto.js';
import {
  buildBomItemPaths,
  collectBomSubtreeIds,
  compareBomPaths,
} from './bom-tree.js';
import { buildItemOperationLog } from './item-operation-log.js';
import { BomItemResDto } from './dto/bom-item.res.dto.js';
import { CreateBomItemReqDto } from './dto/create-bom-item.req.dto.js';
import { UpdateBomItemReqDto } from './dto/update-bom-item.req.dto.js';

/**
 * Cây BOM một item FG — `bom_items` chứa node COMPONENT (cấu trúc con, `code`/`name` riêng,
 * không trỏ item) lẫn lá SUPPLY (trỏ `items`).
 * SUPPLY luôn là lá: không được nhận con (`E052`) và không được gắn `bom_operations`
 * (`E063`); ngược lại, SUPPLY chỉ được gắn vào node chưa có con COMPONENT (`E273`), trừ vật tư
 * ngoài cấu trúc (`isOffStructure`).
 * Xem `docs/CODEMAPS/product-structure.md`.
 */
@Injectable()
export class BomsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly filesService: FilesService,
    private readonly unitsService: UnitsService,
  ) {}

  async getBomItems(itemId: string): Promise<BomItemResDto[]> {
    await this.ensureItemExists(itemId);

    const bom = await this.db.query.boms.findFirst({
      columns: { id: true },
      where: { itemId },
    });

    // Chưa có BOM (chưa ghi node nào) → mảng rỗng. Cấp 0 (chính item FG) không nằm trong mảng này
    // — FE đọc thông tin Cấp 0 qua `GET /items/:itemId` và công đoạn Cấp 0 qua
    // `GET /items/:itemId/operations`.
    if (!bom) {
      return [];
    }

    // Sắp theo (level, sortOrder, createdAt) — chưa phải depth-first theo từng nhánh, nhưng đủ để
    // `buildBomItemPaths` bên dưới gom đúng theo cha (2 node cùng cha luôn cùng level).
    const activeBomItems = await this.db
      .select({
        id: bomItems.id,
        parentId: bomItems.parentId,
        type: bomItems.type,
        itemId: bomItems.itemId,
        // Node COMPONENT mang `code`/`name` trên chính dòng; node SUPPLY đọc từ item được
        // trỏ tới.
        code: sql<string>`coalesce(${bomItems.code}, ${items.code})`,
        name: sql<string>`coalesce(${bomItems.name}, ${items.name})`,
        revision: items.revision,
        image: getTableColumns(files),
        unit: getTableColumns(units),
        quantity: bomItems.quantity,
        level: bomItems.level,
        sortOrder: bomItems.sortOrder,
        note: bomItems.note,
        isOffStructure: bomItems.isOffStructure,
      })
      .from(bomItems)
      .leftJoin(items, eq(bomItems.itemId, items.id))
      .leftJoin(
        units,
        eq(units.id, sql`coalesce(${items.unitId}, ${bomItems.unitId})`),
      )
      .leftJoin(
        files,
        eq(
          files.id,
          sql`coalesce(${items.imageFileId}, ${bomItems.imageFileId})`,
        ),
      )
      .where(and(eq(bomItems.bomId, bom.id), isNull(bomItems.deletedAt)))
      .orderBy(
        asc(bomItems.level),
        asc(bomItems.sortOrder),
        asc(bomItems.createdAt),
      );

    // Vật tư ngoài cấu trúc không tính vào path nên STT của Part không đổi — chúng đứng ngay sau
    // node chủ (Cấp 0 → đầu mảng), `path` mượn của chủ.
    const treeBomItems = activeBomItems.filter(
      (bomItem) => !bomItem.isOffStructure,
    );
    const offStructureBomItems = activeBomItems.filter(
      (bomItem) => bomItem.isOffStructure,
    );
    const pathByBomItemId = buildBomItemPaths(treeBomItems);
    treeBomItems.sort((bomItem, nextBomItem) =>
      compareBomPaths(
        pathByBomItemId.get(bomItem.id) ?? [],
        pathByBomItemId.get(nextBomItem.id) ?? [],
      ),
    );

    // Một query cho cả cây thay vì N+1 theo từng node — FE hiện chuỗi công đoạn ngay trên bảng cây.
    const bomSteps = await this.db
      .select({
        bomItemId: bomOperations.bomItemId,
        id: bomOperations.id,
        type: bomOperations.type,
        sortOrder: bomOperations.sortOrder,
        note: bomOperations.note,
        createdAt: bomOperations.createdAt,
        updatedAt: bomOperations.updatedAt,
        operation: operations,
      })
      .from(bomOperations)
      .innerJoin(operations, eq(operations.id, bomOperations.operationId))
      .where(
        and(
          inArray(
            bomOperations.bomItemId,
            treeBomItems.map((bomItem) => bomItem.id),
          ),
          isNull(bomOperations.deletedAt),
        ),
      )
      .orderBy(
        asc(bomOperations.bomItemId),
        asc(bomOperations.sortOrder),
        asc(bomOperations.createdAt),
      );
    const stepsByBomItemId = groupBy(bomSteps, ({ bomItemId }) => bomItemId);

    const offStructureByOwnerId = groupBy(
      offStructureBomItems,
      (bomItem) => bomItem.parentId,
    );
    const toOffStructureBomItems = (ownerId: string | null, path: number[]) =>
      (offStructureByOwnerId.get(ownerId) ?? []).map((bomItem) => ({
        ...bomItem,
        path,
        operations: [],
      }));

    const treeNodes = [
      ...toOffStructureBomItems(null, []),
      ...treeBomItems.flatMap((bomItem) => {
        const path = pathByBomItemId.get(bomItem.id) ?? [];
        return [
          {
            ...bomItem,
            path,
            operations: plainToInstance(
              BomOperationResDto,
              stepsByBomItemId.get(bomItem.id) ?? [],
              { excludeExtraneousValues: true },
            ),
          },
          ...toOffStructureBomItems(bomItem.id, path),
        ];
      }),
    ];

    return plainToInstance(BomItemResDto, treeNodes, {
      excludeExtraneousValues: true,
    });
  }

  async createBomItem(
    itemId: string,
    reqDto: CreateBomItemReqDto,
    userId: string,
  ): Promise<void> {
    const rootItem = await this.ensureItemExists(itemId);
    if (rootItem.type === ItemType.SUPPLY) {
      throw new AppException(ErrorCode.E111, HttpStatus.BAD_REQUEST);
    }

    this.ensureBomItemShapeValid(reqDto);
    if (reqDto.type === BomType.SUPPLY) {
      // `ensureBomItemShapeValid` đã đảm bảo SUPPLY luôn kèm `itemId`.
      const supplyItem = await this.ensureItemExists(reqDto.itemId!);
      if (supplyItem.type !== ItemType.SUPPLY) {
        throw new AppException(ErrorCode.E270, HttpStatus.BAD_REQUEST);
      }
    }
    this.ensureComponentOnlyFields(reqDto.type, reqDto);
    if (reqDto.unitId) {
      await this.unitsService.ensureUnitExists(reqDto.unitId);
    }
    this.ensureQuantityValid(reqDto.type, reqDto.quantity);

    const existingBom = await this.db.query.boms.findFirst({
      columns: { id: true },
      where: { itemId },
    });

    // `reqDto.parentId` là id một node `bom_items` thật, hoặc omit/null nghĩa là con trực tiếp của
    // Cấp 0. `ensureParentBomItemExists` tự trả `E051` nếu chưa có BOM (không dòng nào khớp).
    let parentId: string | null = null;
    if (reqDto.parentId) {
      const parentBomItem = await this.ensureParentBomItemExists(
        itemId,
        reqDto.parentId,
      );
      // SUPPLY là lá — không được nhận node con.
      if (parentBomItem.type === BomType.SUPPLY) {
        throw new AppException(ErrorCode.E052, HttpStatus.BAD_REQUEST);
      }
      parentId = reqDto.parentId;
    }

    if (reqDto.imageFileId) {
      await this.filesService.linkFiles([reqDto.imageFileId]);
    }

    await this.db.transaction(async (tx) => {
      const { bomId } = await this.getOrCreateBomId(
        tx,
        itemId,
        existingBom?.id,
        userId,
      );
      await this.lockBomStructure(tx, bomId);

      if (reqDto.type === BomType.SUPPLY) {
        if (!reqDto.isOffStructure) {
          await this.ensureParentHasNoComponents(tx, bomId, parentId);
        }
        // `ensureBomItemShapeValid` đã đảm bảo SUPPLY luôn kèm `itemId`.
        await this.validateSupplyUniqueness(
          tx,
          bomId,
          parentId,
          reqDto.itemId!,
        );
      } else {
        await this.ensureParentHasNoSupplyMaterials(tx, bomId, parentId);
      }

      let parentLevel = 0;
      if (parentId) {
        const lockedParent = await this.lockActiveBomItem(tx, parentId);
        parentLevel = lockedParent.level;
      }

      await tx.insert(bomItems).values({
        ...reqDto,
        bomId,
        parentId,
        itemId: reqDto.itemId ?? null,
        code: reqDto.code ?? null,
        name: reqDto.name ?? null,
        level: parentLevel + 1,
        sortOrder: reqDto.sortOrder ?? 0,
        createdBy: userId,
      });
    });
  }

  /** Chỉ sửa SL/note (+ `code`/`name`/`unitId`/`imageFileId` của node COMPONENT) —
   * `type`/`itemId`/`parentId` bất biến, đổi thì xoá + thêm lại. */
  async updateBomItem(
    itemId: string,
    bomItemId: string,
    reqDto: UpdateBomItemReqDto,
  ): Promise<void> {
    await this.ensureItemExists(itemId);

    const bomItem = await this.ensureBomItemExists(itemId, bomItemId);

    if (
      bomItem.type === BomType.SUPPLY &&
      (reqDto.code !== undefined || reqDto.name !== undefined)
    ) {
      throw new AppException(ErrorCode.E271, HttpStatus.BAD_REQUEST);
    }
    if (reqDto.quantity !== undefined) {
      this.ensureQuantityValid(bomItem.type, reqDto.quantity);
    }
    this.ensureComponentOnlyFields(bomItem.type, reqDto);
    if (reqDto.unitId) {
      await this.unitsService.ensureUnitExists(reqDto.unitId);
    }
    if (reqDto.imageFileId) {
      await this.filesService.linkFiles([reqDto.imageFileId]);
    }

    if (hasFields(reqDto)) {
      await this.db
        .update(bomItems)
        .set(reqDto)
        .where(and(eq(bomItems.id, bomItemId), isNull(bomItems.deletedAt)));
    }
  }

  async deleteBomItem(
    itemId: string,
    bomItemId: string,
    userId: string,
  ): Promise<void> {
    await this.ensureItemExists(itemId);

    const { bomId } = await this.ensureBomItemExists(itemId, bomItemId);

    await this.db.transaction(async (tx) => {
      await this.lockBomStructure(tx, bomId);
      // Chờ các request đang thêm công đoạn vào Part (giữ `FOR SHARE`) xong, và chặn request mới,
      // để câu đọc công đoạn ngay sau đó thấy đủ.
      const activeBomItems = await tx
        .select({
          id: bomItems.id,
          parentId: bomItems.parentId,
          code: bomItems.code,
        })
        .from(bomItems)
        .where(and(eq(bomItems.bomId, bomId), isNull(bomItems.deletedAt)))
        .for('update');
      const deletedPart = activeBomItems.find(
        (bomItem) => bomItem.id === bomItemId,
      );
      // Request xoá đồng thời đến sau: khoá xong mới thấy Part đã bị xoá.
      if (!deletedPart) {
        throw new AppException(ErrorCode.E050, HttpStatus.NOT_FOUND);
      }

      const deletedBomItemIds = collectBomSubtreeIds(activeBomItems, bomItemId);
      // Cùng một mốc thời gian cho cả nhánh để sau này nhận ra các dòng bị xoá chung một lần.
      const softDeleteFields = { deletedAt: new Date(), deletedBy: userId };

      await this.softDeleteStepsOfDeletedParts(tx, {
        itemId,
        deletedPartCode: deletedPart.code,
        deletedBomItemIds,
        softDeleteFields,
      });

      await tx
        .update(bomItems)
        .set(softDeleteFields)
        .where(inArray(bomItems.id, deletedBomItemIds));
    });
  }

  /** Xếp hàng các thao tác thêm và xoá node trên cùng một BOM: request xoá không thấy Part con đang
   * được thêm dở nên sẽ bỏ sót nó, mà xoá mềm không có FK cascade nào dọn giúp. Dùng
   * `NO KEY UPDATE` để không chặn việc thêm công đoạn, vốn chỉ cần `FOR KEY SHARE` của FK `bom_id`. */
  private async lockBomStructure(
    tx: DbTransaction,
    bomId: string,
  ): Promise<void> {
    await tx
      .select({ id: boms.id })
      .from(boms)
      .where(eq(boms.id, bomId))
      .for('no key update');
  }

  /** Công đoạn của Part bị xoá phải xoá mềm và ghi log cùng Part, vì mọi chỗ đọc công đoạn lọc trên
   * chính `bom_operations.deleted_at`. */
  private async softDeleteStepsOfDeletedParts(
    tx: DbTransaction,
    params: {
      itemId: string;
      deletedPartCode: string | null;
      deletedBomItemIds: string[];
      softDeleteFields: { deletedAt: Date; deletedBy: string };
    },
  ): Promise<void> {
    // Khoá để không ghi log trùng với request đang xoá riêng một công đoạn trong nhánh này.
    const activeSteps = await tx
      .select({
        id: bomOperations.id,
        bomItemId: bomOperations.bomItemId,
        operationId: bomOperations.operationId,
        type: bomOperations.type,
        sortOrder: bomOperations.sortOrder,
        note: bomOperations.note,
        operationCode: operations.code,
        operationName: operations.name,
        partCode: bomItems.code,
      })
      .from(bomOperations)
      .innerJoin(operations, eq(operations.id, bomOperations.operationId))
      .innerJoin(bomItems, eq(bomItems.id, bomOperations.bomItemId))
      .where(
        and(
          inArray(bomOperations.bomItemId, params.deletedBomItemIds),
          isNull(bomOperations.deletedAt),
        ),
      )
      .orderBy(asc(bomOperations.bomItemId), asc(bomOperations.sortOrder))
      .for('update', { of: bomOperations });

    if (activeSteps.length === 0) {
      return;
    }

    await tx.insert(itemOperationLogs).values(
      activeSteps.map((step) =>
        buildItemOperationLog({
          itemId: params.itemId,
          action: ItemOperationLogAction.DELETED_WITH_PART,
          deletedPartCode: params.deletedPartCode,
          step,
          performedBy: params.softDeleteFields.deletedBy,
        }),
      ),
    );

    await tx
      .update(bomOperations)
      .set(params.softDeleteFields)
      .where(
        and(
          inArray(bomOperations.bomItemId, params.deletedBomItemIds),
          isNull(bomOperations.deletedAt),
        ),
      );
  }

  /** Giữ Part không bị xoá cho tới hết transaction ghi con hoặc công đoạn vào nó: xoá mềm không còn
   * FK nào chặn việc gắn vào một Part vừa xoá. Public vì `BomOperationsService` cũng cần. */
  async lockActiveBomItem(
    tx: DbTransaction,
    bomItemId: string,
  ): Promise<{ level: number; code: string | null }> {
    const [bomItem] = await tx
      .select({ level: bomItems.level, code: bomItems.code })
      .from(bomItems)
      .where(and(eq(bomItems.id, bomItemId), isNull(bomItems.deletedAt)))
      .limit(1)
      .for('share');

    if (!bomItem) {
      throw new AppException(ErrorCode.E051, HttpStatus.NOT_FOUND);
    }

    return bomItem;
  }

  /** Dùng chung với `BomOperationsService` (`BomOperationsModule` import `BomsModule`). */
  async ensureItemExists(
    itemId: string,
  ): Promise<{ id: string; type: ItemType }> {
    const item = await this.db.query.items.findFirst({
      columns: { id: true, type: true },
      where: { id: itemId, deletedAt: { isNull: true } },
    });

    if (!item) {
      throw new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND);
    }

    return item;
  }

  /** Kiểm hình dạng node (SUPPLY chỉ có `itemId`, COMPONENT chỉ có `code`+`name`) ở đây để trả
   * 400 thay vì để CHECK `chk_bom_items_node_shape` ở DB nổ thành 500. */
  private ensureBomItemShapeValid(payload: CreateBomItemReqDto): void {
    const isValid =
      payload.type === BomType.SUPPLY
        ? !!payload.itemId && payload.code == null && payload.name == null
        : !payload.itemId &&
          !!payload.code &&
          !!payload.name &&
          !payload.isOffStructure;

    if (!isValid) {
      throw new AppException(ErrorCode.E271, HttpStatus.BAD_REQUEST);
    }
  }

  /** ĐVT/ảnh riêng chỉ COMPONENT được gán — SUPPLY đã có cả hai qua join item
   * (`chk_bom_items_node_shape` chặn ở tầng DB, đây là kiểm sớm để trả 400 thay vì 500). */
  private ensureComponentOnlyFields(
    type: BomType,
    reqDto: Pick<UpdateBomItemReqDto, 'unitId' | 'imageFileId'>,
  ): void {
    if (
      type !== BomType.COMPONENT &&
      (reqDto.unitId !== undefined || reqDto.imageFileId !== undefined)
    ) {
      throw new AppException(ErrorCode.E271, HttpStatus.BAD_REQUEST);
    }
  }

  /** COMPONENT bắt buộc SL nguyên (cấu trúc lắp ráp); SUPPLY được phép SL lẻ (định mức
   * vật tư). */
  private ensureQuantityValid(type: BomType, quantity: number): void {
    if (type === BomType.COMPONENT && !Number.isInteger(quantity)) {
      throw new AppException(ErrorCode.E055, HttpStatus.BAD_REQUEST);
    }
  }

  /** Vật tư chỉ gắn vào node chưa có con COMPONENT — `parentId: null` nghĩa là ngay dưới Cấp 0
   * (không phải một node thật), nên cần lọc kèm `bomId` thay vì chỉ `parentId`. */
  private async ensureParentHasNoComponents(
    tx: DbTransaction,
    bomId: string,
    parentId: string | null,
  ): Promise<void> {
    const componentChild = await tx.query.bomItems.findFirst({
      columns: { id: true },
      where: {
        bomId,
        parentId: parentId ?? { isNull: true },
        type: BomType.COMPONENT,
        deletedAt: { isNull: true },
      },
    });

    if (componentChild) {
      throw new AppException(ErrorCode.E273, HttpStatus.BAD_REQUEST);
    }
  }

  /** Thêm COMPONENT biến node cha thành node cấu trúc, nên node đó không được còn vật tư SUPPLY khai
   * trực tiếp (`E340`); người dùng xoá vật tư trước. Vật tư ngoài cấu trúc không bị tính. */
  private async ensureParentHasNoSupplyMaterials(
    tx: DbTransaction,
    bomId: string,
    parentId: string | null,
  ): Promise<void> {
    const supplyMaterial = await tx.query.bomItems.findFirst({
      columns: { id: true },
      where: {
        bomId,
        parentId: parentId ?? { isNull: true },
        type: BomType.SUPPLY,
        isOffStructure: false,
        deletedAt: { isNull: true },
      },
    });

    if (supplyMaterial) {
      throw new AppException(ErrorCode.E340, HttpStatus.CONFLICT);
    }
  }

  /** Chặn thêm cùng `itemId` hai lần dưới cùng node cha — nổ BOM sẽ cộng trùng nhu cầu nếu lọt.
   * `parentId: null` nghĩa là ngay dưới Cấp 0 (không phải một node thật), lọc bằng `isNull` thay
   * vì so `=` (Postgres không khớp NULL với NULL qua `=`). Chạy trong `tx` của `createBomItem` vì
   * phải sau khi `getOrCreateBomId` resolve xong `bomId`. */
  private async validateSupplyUniqueness(
    tx: DbTransaction,
    bomId: string,
    parentId: string | null,
    itemId: string,
  ): Promise<void> {
    const duplicate = await tx.query.bomItems.findFirst({
      columns: { id: true },
      where: {
        bomId,
        parentId: parentId ?? { isNull: true },
        itemId,
        deletedAt: { isNull: true },
      },
    });

    if (duplicate) {
      throw new AppException(ErrorCode.E245, HttpStatus.CONFLICT);
    }
  }

  /** Node cha (hoặc node chủ của công đoạn) phải thuộc đúng BOM của `itemId` — chặn
   * `bomItemId` của cây item khác lọt qua. Trả `type` để caller tự kiểm SUPPLY (lá không nhận con
   * `E052`, không nhận công đoạn `E063`). Public vì `BomOperationsService` và `BomSuppliesService`
   * cũng cần. */
  async ensureParentBomItemExists(
    itemId: string,
    parentId: string,
  ): Promise<{ type: BomType }> {
    const parentNode = await this.db.query.bomItems.findFirst({
      columns: { type: true },
      where: { id: parentId, deletedAt: { isNull: true }, bom: { itemId } },
    });

    if (!parentNode) {
      throw new AppException(ErrorCode.E051, HttpStatus.NOT_FOUND);
    }

    return parentNode;
  }

  private async ensureBomItemExists(
    itemId: string,
    bomItemId: string,
  ): Promise<{ bomId: string; type: BomType }> {
    const bomItem = await this.db.query.bomItems.findFirst({
      columns: { bomId: true, type: true },
      where: { id: bomItemId, deletedAt: { isNull: true }, bom: { itemId } },
    });

    if (!bomItem) {
      throw new AppException(ErrorCode.E050, HttpStatus.NOT_FOUND);
    }

    return bomItem;
  }

  /** Header `boms` sinh lười — get-or-create trong transaction ghi node đầu tiên của item.
   * `onConflictDoNothing` (trên `boms.itemId`) là chốt chặn race thật: Postgres khoá dòng đang
   * insert tới khi giao dịch thắng cuộc đua commit, nhánh thua (`createdBom` rỗng) đọc lại luôn thấy
   * header đã có sẵn. `existingBomId` (đọc trước transaction) chỉ để tránh round-trip insert thừa
   * khi header đã chắc chắn có sẵn. Public vì `RoutingsService` (`RoutingsModule` import
   * `BomsModule`) cần header này để ghi công đoạn Cấp 0 đầu tiên của item. */
  async getOrCreateBomId(
    tx: DbTransaction,
    itemId: string,
    existingBomId: string | undefined,
    userId: string,
  ): Promise<{ bomId: string }> {
    if (existingBomId) {
      return { bomId: existingBomId };
    }

    const [createdBom] = await tx
      .insert(boms)
      .values({ itemId, createdBy: userId })
      .onConflictDoNothing({ target: boms.itemId })
      .returning({ id: boms.id });

    if (createdBom) {
      return { bomId: createdBom.id };
    }

    const [concurrentBom] = await tx
      .select({ id: boms.id })
      .from(boms)
      .where(eq(boms.itemId, itemId))
      .limit(1);

    return { bomId: concurrentBom.id };
  }
}
