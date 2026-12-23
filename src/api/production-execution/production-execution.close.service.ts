import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, ne, notInArray } from 'drizzle-orm';

import { roundDecimal } from '../../common/utils/decimal.js';
import { vnToday } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  NcrStatus,
  ncrs,
  OperationType,
  outsourcingOrderItems,
  outsourcingOrders,
  OutsourcingOrderStatus,
  productionJobLogs,
  ProductionJobLogAction,
  productionJobOperations,
  ProductionJobBomItemType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OperationAccessService } from '../operations/operation-access.service.js';
import { closeJobIfQcCovered } from '../oqc/oqc.query.js';
import {
  assertJobInProgress,
  closeJobIfFinalAssemblyDone,
  countPendingOperations,
  getOperationInputQuantities,
} from '../production-jobs/production-jobs.query.js';
import type { CloseJobOperationReq } from './schemas/close-job-operation.req.schema.js';

@Injectable()
export class ProductionExecutionCloseService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly operationAccess: OperationAccessService,
  ) {}

  async closeOperation(
    jobOperationId: string,
    body: CloseJobOperationReq,
    payload: JwtPayloadType,
  ): Promise<void> {
    const operation = await this.getOperationWithContext(jobOperationId);

    await this.operationAccess.assertCanAccess(payload, operation.operationId);
    assertJobInProgress(operation.productionJob.status);

    await this.db.transaction(async (tx) => {
      const lockedOperation = await this.lockOperation(tx, jobOperationId);

      if (lockedOperation.completedDate) {
        throw new AppException(ErrorCode.E365, HttpStatus.CONFLICT);
      }

      const { usesNgThreshold } = operation.productionJob;
      const isShort = !(
        usesNgThreshold &&
        (await this.isRequiredQuantityReached(tx, operation, lockedOperation))
      );

      if (isShort) {
        this.assertReasonGiven(body.reason, usesNgThreshold);
        await this.assertNoPendingNcr(tx, jobOperationId);
        await this.assertOutsourcedGoodsReceived(tx, lockedOperation);
      }

      const isFinalAssembly =
        operation.bomItem.itemType === ProductionJobBomItemType.FG;

      if (
        isFinalAssembly &&
        isShort &&
        (await countPendingOperations(tx, operation.productionJobId, false)) > 0
      ) {
        throw new AppException(ErrorCode.E210, HttpStatus.BAD_REQUEST);
      }

      await tx
        .update(productionJobOperations)
        .set({
          completedDate: vnToday(),
          manualClosedAt: new Date(),
          manualClosedBy: payload.userId,
          manualCloseReason: body.reason ?? null,
        })
        .where(eq(productionJobOperations.id, jobOperationId));

      const plannedQuantity = operation.bomItem.plannedQuantity;
      const shortfall = roundDecimal(
        Math.max(plannedQuantity - lockedOperation.completedQuantity, 0),
      );

      await this.insertLog(
        tx,
        operation.productionJobId,
        ProductionJobLogAction.OPERATION_CLOSED,
        `Đóng tay công đoạn "${operation.name}": kế hoạch ${plannedQuantity}, đạt ${lockedOperation.completedQuantity}, NG ${lockedOperation.rejectedQuantity}, thiếu ${shortfall}.${body.reason ? ` Lý do: ${body.reason}` : ''}`,
        payload.userId,
      );

      if (isFinalAssembly) {
        await closeJobIfFinalAssemblyDone(tx, operation.productionJobId);
        await closeJobIfQcCovered(
          tx,
          operation.productionJobId,
          payload.userId,
        );
      }
    });
  }

  async reopenOperation(
    jobOperationId: string,
    payload: JwtPayloadType,
  ): Promise<void> {
    const operation = await this.getOperationWithContext(jobOperationId);

    await this.operationAccess.assertCanAccess(payload, operation.operationId);
    assertJobInProgress(operation.productionJob.status);

    await this.db.transaction(async (tx) => {
      const lockedOperation = await this.lockOperation(tx, jobOperationId);

      if (!lockedOperation.manualClosedAt) {
        throw new AppException(ErrorCode.E366, HttpStatus.CONFLICT);
      }

      await this.assertSuccessorsNotReportedSince(
        tx,
        lockedOperation.successorId,
        lockedOperation.manualClosedAt,
      );

      const plannedQuantity = operation.bomItem.plannedQuantity;
      const completesByQuantity =
        !operation.productionJob.usesNgThreshold ||
        lockedOperation.type === OperationType.OUTSOURCE;
      const isFullyReported =
        completesByQuantity &&
        roundDecimal(lockedOperation.completedQuantity) >=
          roundDecimal(plannedQuantity);

      await tx
        .update(productionJobOperations)
        .set({
          manualClosedAt: null,
          manualClosedBy: null,
          manualCloseReason: null,
          completedDate: isFullyReported ? lockedOperation.completedDate : null,
        })
        .where(eq(productionJobOperations.id, jobOperationId));

      await this.insertLog(
        tx,
        operation.productionJobId,
        ProductionJobLogAction.OPERATION_REOPENED,
        `Mở lại công đoạn "${operation.name}" đã đóng tay (đạt ${lockedOperation.completedQuantity}/${plannedQuantity})`,
        payload.userId,
      );
    });
  }

  private async getOperationWithContext(jobOperationId: string) {
    const operation = await this.db.query.productionJobOperations.findFirst({
      where: { id: jobOperationId },
      with: { bomItem: true, productionJob: true },
    });

    if (!operation) {
      throw new AppException(ErrorCode.E091, HttpStatus.NOT_FOUND);
    }

    return operation;
  }

  private async getInputQuantity(
    tx: DbTransaction,
    operation: {
      id: string;
      productionJob: { id: string; ngPercent: number };
    },
  ): Promise<number> {
    const inputQuantities = await getOperationInputQuantities(
      tx,
      operation.productionJob,
    );

    return roundDecimal(inputQuantities.get(operation.id) ?? 0);
  }

  private async isRequiredQuantityReached(
    tx: DbTransaction,
    operation: {
      id: string;
      bomItem: { plannedQuantity: number };
      productionJob: { id: string; ngPercent: number };
    },
    lockedOperation: { completedQuantity: number },
  ): Promise<boolean> {
    const requiredQuantity = Math.min(
      roundDecimal(operation.bomItem.plannedQuantity),
      await this.getInputQuantity(tx, operation),
    );
    const completedQuantity = roundDecimal(lockedOperation.completedQuantity);

    return completedQuantity > 0 && completedQuantity >= requiredQuantity;
  }

  private assertReasonGiven(
    reason: string | undefined,
    usesNgThreshold: boolean,
  ): void {
    if (reason) {
      return;
    }

    if (usesNgThreshold) {
      throw new AppException(
        ErrorCode.E377,
        HttpStatus.CONFLICT,
        'SL đạt chưa chạm mức yêu cầu, cần nhập lý do đóng công đoạn.',
      );
    }

    throw new AppException(
      ErrorCode.V000,
      HttpStatus.UNPROCESSABLE_ENTITY,
      'Cần nhập lý do đóng công đoạn.',
    );
  }

  private async assertNoPendingNcr(
    tx: DbTransaction,
    jobOperationId: string,
  ): Promise<void> {
    const [pendingNcr] = await tx
      .select({ id: ncrs.id })
      .from(ncrs)
      .where(
        and(
          eq(ncrs.productionJobOperationId, jobOperationId),
          notInArray(ncrs.status, [NcrStatus.CLOSED, NcrStatus.PENDING_QC]),
        ),
      )
      .limit(1);

    if (pendingNcr) {
      throw new AppException(ErrorCode.E393, HttpStatus.CONFLICT);
    }
  }

  private async assertOutsourcedGoodsReceived(
    tx: DbTransaction,
    operation: { id: string; type: OperationType; completedQuantity: number },
  ): Promise<void> {
    if (
      operation.type !== OperationType.OUTSOURCE ||
      roundDecimal(operation.completedQuantity) > 0
    ) {
      return;
    }

    const [pendingItem] = await tx
      .select({ id: outsourcingOrderItems.id })
      .from(outsourcingOrderItems)
      .innerJoin(
        outsourcingOrders,
        eq(outsourcingOrders.id, outsourcingOrderItems.outsourcingOrderId),
      )
      .where(
        and(
          eq(outsourcingOrderItems.productionJobOperationId, operation.id),
          ne(outsourcingOrders.status, OutsourcingOrderStatus.CANCELLED),
        ),
      )
      .limit(1);

    if (pendingItem) {
      throw new AppException(ErrorCode.E395, HttpStatus.CONFLICT);
    }
  }

  private async lockOperation(tx: DbTransaction, jobOperationId: string) {
    const [operation] = await tx
      .select()
      .from(productionJobOperations)
      .where(eq(productionJobOperations.id, jobOperationId))
      .for('update');

    if (!operation) {
      throw new AppException(ErrorCode.E091, HttpStatus.NOT_FOUND);
    }

    return operation;
  }

  private async assertSuccessorsNotReportedSince(
    tx: DbTransaction,
    firstSuccessorId: string | null,
    closedAt: Date,
  ): Promise<void> {
    const visitedIds = new Set<string>();
    let successorId = firstSuccessorId;

    while (successorId && !visitedIds.has(successorId)) {
      visitedIds.add(successorId);

      const [successor] = await tx
        .select({
          lastReportedAt: productionJobOperations.lastReportedAt,
          successorId: productionJobOperations.successorId,
        })
        .from(productionJobOperations)
        .where(eq(productionJobOperations.id, successorId));

      if (!successor) {
        return;
      }

      if (successor.lastReportedAt && successor.lastReportedAt > closedAt) {
        throw new AppException(ErrorCode.E367, HttpStatus.CONFLICT);
      }

      successorId = successor.successorId;
    }
  }

  private async insertLog(
    tx: DbTransaction,
    productionJobId: string,
    action: ProductionJobLogAction,
    content: string,
    performedBy: string,
  ): Promise<void> {
    await tx.insert(productionJobLogs).values({
      productionJobId,
      action,
      content: content.slice(0, 1000),
      performedBy,
    });
  }
}
