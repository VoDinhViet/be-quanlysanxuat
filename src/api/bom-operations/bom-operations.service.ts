import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { and, count, eq, inArray, isNull, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { BomsService } from '../boms/boms.service.js';
import {
  buildItemOperationLog,
  describeStepChanges,
} from '../boms/item-operation-log.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  bomItems,
  bomOperations,
  BomType,
  ItemOperationLogAction,
  itemOperationLogs,
  operations,
  OperationType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { BomOperationResDto } from './dto/bom-operation.res.dto.js';
import type { CreateBomOperationReq } from './schemas/create-bom-operation.req.schema.js';
import type { GetBomOperationsReq } from './schemas/get-bom-operations.req.schema.js';
import type { UpdateBomOperationReq } from './schemas/update-bom-operation.req.schema.js';

@Injectable()
export class BomOperationsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly bomsService: BomsService,
  ) {}

  async getBomOperations(
    itemId: string,
    bomItemId: string,
    query: GetBomOperationsReq,
  ): Promise<OffsetPaginatedDto<BomOperationResDto>> {
    await this.bomsService.ensureItemExists(itemId);
    await this.bomsService.ensureParentBomItemExists(itemId, bomItemId);

    const keyword = query.q ? containsPattern(query.q) : undefined;
    const filtersOf = (table: typeof bomOperations) =>
      and(
        eq(table.bomItemId, bomItemId),
        isNull(table.deletedAt),
        // `findMany` không join `operations` (chỉ nạp qua `with`), nên lọc bằng truy vấn con trả về id.
        keyword
          ? inArray(
              table.operationId,
              this.db
                .select({ id: operations.id })
                .from(operations)
                .where(
                  or(
                    unaccentILike(operations.code, keyword),
                    unaccentILike(operations.name, keyword),
                  ),
                ),
            )
          : undefined,
      );

    const [bomSteps, [{ total }]] = await Promise.all([
      this.db.query.bomOperations.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        with: { operation: true },
        orderBy: { sortOrder: 'asc', createdAt: 'asc' },
        limit: query.limit,
        offset: getOffset(query),
      }),
      this.db
        .select({ total: count() })
        .from(bomOperations)
        .where(filtersOf(bomOperations)),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(BomOperationResDto, bomSteps, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, query),
    );
  }

  async createBomOperation(
    itemId: string,
    bomItemId: string,
    body: CreateBomOperationReq,
    userId: string,
  ): Promise<void> {
    await this.bomsService.ensureItemExists(itemId);
    const bomItem = await this.bomsService.ensureParentBomItemExists(
      itemId,
      bomItemId,
    );
    // SUPPLY là lá — không được gắn `bom_operations`.
    if (bomItem.type === BomType.SUPPLY) {
      throw new AppException(ErrorCode.E063, HttpStatus.BAD_REQUEST);
    }
    const operation = await this.ensureOperationExists(body.operationId);

    await this.db.transaction(async (tx) => {
      const part = await this.bomsService.lockActiveBomItem(tx, bomItemId);

      const [createdStep] = await tx
        .insert(bomOperations)
        .values({
          bomItemId,
          operationId: body.operationId,
          type: operation.type,
          sortOrder: body.sortOrder ?? 0,
          note: body.note,
          createdBy: userId,
        })
        .returning({
          id: bomOperations.id,
          bomItemId: bomOperations.bomItemId,
          operationId: bomOperations.operationId,
          type: bomOperations.type,
          sortOrder: bomOperations.sortOrder,
          note: bomOperations.note,
        });

      await tx.insert(itemOperationLogs).values(
        buildItemOperationLog({
          itemId,
          action: ItemOperationLogAction.CREATED,
          step: {
            ...createdStep,
            operationCode: operation.code,
            operationName: operation.name,
            partCode: part.code,
          },
          performedBy: userId,
        }),
      );
    });
  }

  /** Chỉ sửa STT/note — `operationId` bất biến, đổi thì xoá + thêm lại. */
  async updateBomOperation(
    itemId: string,
    bomItemId: string,
    stepId: string,
    body: UpdateBomOperationReq,
    userId: string,
  ): Promise<void> {
    await this.bomsService.ensureItemExists(itemId);
    await this.bomsService.ensureParentBomItemExists(itemId, bomItemId);

    await this.db.transaction(async (tx) => {
      const step = await this.lockActiveStep(tx, bomItemId, stepId);

      await tx
        .update(bomOperations)
        .set(body)
        .where(eq(bomOperations.id, stepId));

      const changes = describeStepChanges(step, body);
      if (changes) {
        await tx.insert(itemOperationLogs).values(
          buildItemOperationLog({
            itemId,
            action: ItemOperationLogAction.UPDATED,
            changes,
            step,
            performedBy: userId,
          }),
        );
      }
    });
  }

  async deleteBomOperation(
    itemId: string,
    bomItemId: string,
    stepId: string,
    userId: string,
  ): Promise<void> {
    await this.bomsService.ensureItemExists(itemId);
    await this.bomsService.ensureParentBomItemExists(itemId, bomItemId);

    await this.db.transaction(async (tx) => {
      const step = await this.lockActiveStep(tx, bomItemId, stepId);

      await tx.insert(itemOperationLogs).values(
        buildItemOperationLog({
          itemId,
          action: ItemOperationLogAction.DELETED,
          step,
          performedBy: userId,
        }),
      );

      await tx
        .update(bomOperations)
        .set({ deletedAt: new Date(), deletedBy: userId })
        .where(eq(bomOperations.id, stepId));
    });
  }

  /** Khoá dòng để hai request đồng thời không cùng ghi log cho một lần sửa/xoá: request đến sau đọc
   * lại thấy `deletedAt` đã có và nhận `E109`. */
  private async lockActiveStep(
    tx: DbTransaction,
    bomItemId: string,
    stepId: string,
  ) {
    const [step] = await tx
      .select({
        id: bomOperations.id,
        bomItemId: bomOperations.bomItemId,
        operationId: bomOperations.operationId,
        operationCode: operations.code,
        operationName: operations.name,
        type: bomOperations.type,
        sortOrder: bomOperations.sortOrder,
        note: bomOperations.note,
        partCode: bomItems.code,
      })
      .from(bomOperations)
      .innerJoin(operations, eq(operations.id, bomOperations.operationId))
      .innerJoin(bomItems, eq(bomItems.id, bomOperations.bomItemId))
      .where(
        and(
          eq(bomOperations.id, stepId),
          eq(bomOperations.bomItemId, bomItemId),
          isNull(bomOperations.deletedAt),
        ),
      )
      .limit(1)
      .for('update', { of: bomOperations });

    if (!step) {
      throw new AppException(ErrorCode.E109, HttpStatus.NOT_FOUND);
    }

    return step;
  }

  /** Trùng check tồn tại với `OperationsService.ensureOperationExists` — cố ý không inject qua DI
   * để module này đứng độc lập, giống cách `ItemsService` tự query. */
  private async ensureOperationExists(
    operationId: string,
  ): Promise<{ id: string; code: string; name: string; type: OperationType }> {
    const operation = await this.db.query.operations.findFirst({
      columns: { id: true, code: true, name: true, type: true },
      where: { id: operationId, deletedAt: { isNull: true } },
    });

    if (!operation) {
      throw new AppException(ErrorCode.E046, HttpStatus.NOT_FOUND);
    }

    return operation;
  }
}
