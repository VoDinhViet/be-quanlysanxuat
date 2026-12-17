import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, eq, inArray, isNull, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';
import { z } from 'zod';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { containsPattern, unaccentILike } from '../../common/utils/search.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  ItemOperationLogAction,
  itemOperationLogs,
  operations,
  OperationType,
  productOperations,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { BomsService } from '../boms/boms.service.js';
import {
  buildItemOperationLog,
  describeStepChanges,
} from './item-operation-log.js';
import type { CreateProductOperationReq } from './schemas/create-product-operation.req.schema.js';
import type { GetProductOperationsReq } from './schemas/get-product-operations.req.schema.js';
import {
  productOperationResSchema,
  type ProductOperationRes,
} from './schemas/product-operation.res.schema.js';
import type { UpdateProductOperationReq } from './schemas/update-product-operation.req.schema.js';

/** Công đoạn của một sản phẩm (`product_operations`), mỗi thay đổi ghi `item_operation_logs`. */
@Injectable()
export class ProductOperationsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly bomsService: BomsService,
  ) {}

  async getProductOperations(
    productId: string,
    query: GetProductOperationsReq,
  ): Promise<OffsetPaginatedDto<ProductOperationRes>> {
    await this.bomsService.ensureItemExists(productId);

    const keyword = query.q ? containsPattern(query.q) : undefined;
    const filtersOf = (table: typeof productOperations) =>
      and(
        eq(table.productId, productId),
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

    const [productOperationRows, [{ total }]] = await Promise.all([
      this.db.query.productOperations.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        with: { operation: true },
        orderBy: { sortOrder: 'asc', createdAt: 'asc' },
        limit: query.limit,
        offset: getOffset(query),
      }),
      this.db
        .select({ total: count() })
        .from(productOperations)
        .where(filtersOf(productOperations)),
    ]);

    return new OffsetPaginatedDto(
      z.array(productOperationResSchema).parse(productOperationRows),
      new OffsetPaginationDto(total, query),
    );
  }

  async createProductOperation(
    productId: string,
    body: CreateProductOperationReq,
    userId: string,
  ): Promise<void> {
    await this.bomsService.ensureProductExists(productId);
    const operation = await this.ensureOperationExists(body.operationId);

    await this.db.transaction(async (tx) => {
      const [createdProductOperation] = await tx
        .insert(productOperations)
        .values({
          ...body,
          productId,
          type: operation.type,
          createdBy: userId,
        })
        .returning({
          id: productOperations.id,
          operationId: productOperations.operationId,
          type: productOperations.type,
          sortOrder: productOperations.sortOrder,
          note: productOperations.note,
        });

      await tx.insert(itemOperationLogs).values(
        buildItemOperationLog({
          itemId: productId,
          action: ItemOperationLogAction.CREATED,
          step: {
            ...createdProductOperation,
            operationCode: operation.code,
            operationName: operation.name,
          },
          performedBy: userId,
        }),
      );
    });
  }

  /** Chỉ sửa loại, STT, ghi chú: `operationId` bất biến, đổi thì xoá rồi thêm lại. */
  async updateProductOperation(
    productId: string,
    productOperationId: string,
    body: UpdateProductOperationReq,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const productOperation = await this.lockActiveProductOperation(
        tx,
        productId,
        productOperationId,
      );

      await tx
        .update(productOperations)
        .set(body)
        .where(eq(productOperations.id, productOperationId));

      const changes = describeStepChanges(productOperation, body);
      if (changes) {
        await tx.insert(itemOperationLogs).values(
          buildItemOperationLog({
            itemId: productId,
            action: ItemOperationLogAction.UPDATED,
            changes,
            step: productOperation,
            performedBy: userId,
          }),
        );
      }
    });
  }

  async deleteProductOperation(
    productId: string,
    productOperationId: string,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const productOperation = await this.lockActiveProductOperation(
        tx,
        productId,
        productOperationId,
      );
      await this.ensureNoBomLineUses(tx, productOperationId);

      await tx.insert(itemOperationLogs).values(
        buildItemOperationLog({
          itemId: productId,
          action: ItemOperationLogAction.DELETED,
          step: productOperation,
          performedBy: userId,
        }),
      );

      await tx
        .update(productOperations)
        .set({ deletedAt: new Date(), deletedBy: userId })
        .where(eq(productOperations.id, productOperationId));
    });
  }

  /** Khoá dòng để hai request đồng thời không cùng ghi log cho một lần sửa hay xoá (request đến sau
   * đọc lại thấy `deletedAt` và nhận `E109`), và để dòng BOM không gắn thêm vào công đoạn đang xoá. */
  private async lockActiveProductOperation(
    tx: DbTransaction,
    productId: string,
    productOperationId: string,
  ) {
    const [productOperation] = await tx
      .select({
        id: productOperations.id,
        operationId: productOperations.operationId,
        operationCode: operations.code,
        operationName: operations.name,
        type: productOperations.type,
        sortOrder: productOperations.sortOrder,
        note: productOperations.note,
      })
      .from(productOperations)
      .innerJoin(operations, eq(operations.id, productOperations.operationId))
      .where(
        and(
          eq(productOperations.id, productOperationId),
          eq(productOperations.productId, productId),
          isNull(productOperations.deletedAt),
        ),
      )
      .limit(1)
      .for('update', { of: productOperations });

    if (!productOperation) {
      throw new AppException(ErrorCode.E109, HttpStatus.NOT_FOUND);
    }

    return productOperation;
  }

  /** FK kép từ `bom_lines` không chặn xoá mềm, nên tự kiểm: người dùng gỡ hoặc chuyển dòng sang
   * công đoạn khác trước. */
  private async ensureNoBomLineUses(
    tx: DbTransaction,
    productOperationId: string,
  ): Promise<void> {
    const attachedLine = await tx.query.bomLines.findFirst({
      columns: { id: true },
      where: {
        productOperationId: productOperationId,
        deletedAt: { isNull: true },
      },
    });

    if (attachedLine) {
      throw new AppException(ErrorCode.E372, HttpStatus.CONFLICT);
    }
  }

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
