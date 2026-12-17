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
  boms,
  ItemOperationLogAction,
  itemOperationLogs,
  ItemType,
  operations,
  OperationType,
  routingOperations,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import type { CreateRoutingOperationReq } from './schemas/create-routing-operation.req.schema.js';
import type { GetRoutingOperationsReq } from './schemas/get-routing-operations.req.schema.js';
import { RoutingOperationResDto } from './dto/routing-operation.res.dto.js';
import type { UpdateRoutingOperationReq } from './schemas/update-routing-operation.req.schema.js';

/**
 * Công đoạn Cấp 0 (as-used của chính item FG gốc, không phải một node `bom_items`) — bảng riêng
 * `routing_operations`, neo `boms.id`.
 */
@Injectable()
export class RoutingsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly bomsService: BomsService,
  ) {}

  async getRoutingOperations(
    itemId: string,
    query: GetRoutingOperationsReq,
  ): Promise<OffsetPaginatedDto<RoutingOperationResDto>> {
    await this.bomsService.ensureItemExists(itemId);

    const bom = await this.db.query.boms.findFirst({
      columns: { id: true },
      where: { itemId },
    });

    // Chưa có `boms` header → chưa từng ghi gì (BOM lẫn routing) — mảng rỗng, không phải lỗi.
    if (!bom) {
      return new OffsetPaginatedDto([], new OffsetPaginationDto(0, query));
    }

    const keyword = query.q ? containsPattern(query.q) : undefined;
    const filtersOf = (table: typeof routingOperations) =>
      and(
        eq(table.bomId, bom.id),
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

    const [routingSteps, [{ total }]] = await Promise.all([
      this.db.query.routingOperations.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        with: { operation: true },
        orderBy: { sortOrder: 'asc', createdAt: 'asc' },
        limit: query.limit,
        offset: getOffset(query),
      }),
      this.db
        .select({ total: count() })
        .from(routingOperations)
        .where(filtersOf(routingOperations)),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(RoutingOperationResDto, routingSteps, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, query),
    );
  }

  async createRoutingOperation(
    itemId: string,
    body: CreateRoutingOperationReq,
    userId: string,
  ): Promise<void> {
    const item = await this.bomsService.ensureItemExists(itemId);
    if (item.type === ItemType.SUPPLY) {
      throw new AppException(ErrorCode.E111, HttpStatus.BAD_REQUEST);
    }
    const operation = await this.ensureOperationExists(body.operationId);

    const existingBom = await this.db.query.boms.findFirst({
      columns: { id: true },
      where: { itemId },
    });

    await this.db.transaction(async (tx) => {
      const { bomId } = await this.bomsService.getOrCreateBomId(
        tx,
        itemId,
        existingBom?.id,
        userId,
      );

      const [createdStep] = await tx
        .insert(routingOperations)
        .values({
          bomId,
          operationId: body.operationId,
          type: operation.type,
          sortOrder: body.sortOrder ?? 0,
          note: body.note,
          createdBy: userId,
        })
        .returning({
          id: routingOperations.id,
          operationId: routingOperations.operationId,
          type: routingOperations.type,
          sortOrder: routingOperations.sortOrder,
          note: routingOperations.note,
        });

      await tx.insert(itemOperationLogs).values(
        buildItemOperationLog({
          itemId,
          action: ItemOperationLogAction.CREATED,
          step: {
            ...createdStep,
            operationCode: operation.code,
            operationName: operation.name,
          },
          performedBy: userId,
        }),
      );
    });
  }

  /** Chỉ sửa STT/note — `operationId` bất biến, đổi thì xoá + thêm lại. */
  async updateRoutingOperation(
    itemId: string,
    stepId: string,
    body: UpdateRoutingOperationReq,
    userId: string,
  ): Promise<void> {
    await this.bomsService.ensureItemExists(itemId);

    await this.db.transaction(async (tx) => {
      const step = await this.lockActiveStep(tx, itemId, stepId);

      await tx
        .update(routingOperations)
        .set(body)
        .where(eq(routingOperations.id, stepId));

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

  async deleteRoutingOperation(
    itemId: string,
    stepId: string,
    userId: string,
  ): Promise<void> {
    await this.bomsService.ensureItemExists(itemId);

    await this.db.transaction(async (tx) => {
      const step = await this.lockActiveStep(tx, itemId, stepId);

      await tx.insert(itemOperationLogs).values(
        buildItemOperationLog({
          itemId,
          action: ItemOperationLogAction.DELETED,
          step,
          performedBy: userId,
        }),
      );

      await tx
        .update(routingOperations)
        .set({ deletedAt: new Date(), deletedBy: userId })
        .where(eq(routingOperations.id, stepId));
    });
  }

  /** Khoá dòng để hai request đồng thời không cùng ghi log cho một lần sửa/xoá: request đến sau đọc
   * lại thấy `deletedAt` đã có và nhận `E109`. */
  private async lockActiveStep(
    tx: DbTransaction,
    itemId: string,
    stepId: string,
  ) {
    const [step] = await tx
      .select({
        id: routingOperations.id,
        operationId: routingOperations.operationId,
        operationCode: operations.code,
        operationName: operations.name,
        type: routingOperations.type,
        sortOrder: routingOperations.sortOrder,
        note: routingOperations.note,
      })
      .from(routingOperations)
      .innerJoin(operations, eq(operations.id, routingOperations.operationId))
      .innerJoin(boms, eq(boms.id, routingOperations.bomId))
      .where(
        and(
          eq(routingOperations.id, stepId),
          eq(boms.itemId, itemId),
          isNull(routingOperations.deletedAt),
        ),
      )
      .limit(1)
      .for('update', { of: routingOperations });

    if (!step) {
      throw new AppException(ErrorCode.E109, HttpStatus.NOT_FOUND);
    }

    return step;
  }

  /** Trùng check tồn tại với `OperationsService.ensureOperationExists` — cố ý không inject qua DI
   * để module này đứng độc lập, giống cách `BomOperationsService` tự query. */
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
