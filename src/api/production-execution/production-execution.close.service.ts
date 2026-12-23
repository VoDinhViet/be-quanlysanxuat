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
  ProductionJobStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OperationAccessService } from '../operations/operation-access.service.js';
import {
  assertJobInProgress,
  countOpenOperations,
  getOperationInputQuantities,
  lockJobStatus,
} from '../production-jobs/production-jobs.query.js';
import type { CloseJobOperationReq } from './schemas/close-job-operation.req.schema.js';
import {
  getRequiredQuantity,
  isCompletedByQuantity,
} from '../production-jobs/production-job-operation-quantity.js';
import { syncJobStatus } from '../production-jobs/production-job-status.js';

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
    const { status, usesNgThreshold } = operation.productionJob;
    const canStopWaitingForGoods =
      usesNgThreshold && operation.type === OperationType.OUTSOURCE;
    const isWaitingQc = status === ProductionJobStatus.WAITING_QC;
    if (!(canStopWaitingForGoods && isWaitingQc)) {
      assertJobInProgress(status);
    }

    await this.db.transaction(async (tx) => {
      const lockedOperation = await this.lockOperation(tx, jobOperationId);

      const lockedJobStatus = await lockJobStatus(
        tx,
        operation.productionJobId,
      );
      if (!(
        canStopWaitingForGoods &&
        lockedJobStatus === ProductionJobStatus.WAITING_QC
      )) {
        assertJobInProgress(lockedJobStatus);
      }

      const isStoppingLateGoods =
        canStopWaitingForGoods &&
        lockedOperation.completedDate !== null &&
        lockedOperation.manualClosedAt === null;
      if (lockedOperation.completedDate && !isStoppingLateGoods) {
        throw new AppException(ErrorCode.E365, HttpStatus.CONFLICT);
      }

      const isReasonRequired =
        !usesNgThreshold ||
        isStoppingLateGoods ||
        !(await this.canCloseWithoutReason(tx, operation, lockedOperation));

      if (isReasonRequired) {
        this.assertReasonGiven(body.reason, usesNgThreshold);
        await this.assertNoOpenNcr(tx, jobOperationId);
        await this.assertOutsourcedGoodsReceived(tx, lockedOperation);
      }

      const isFinishedGoodStep =
        operation.bomItem.itemType === ProductionJobBomItemType.FG;

      if (
        isFinishedGoodStep &&
        isReasonRequired &&
        (await countOpenOperations(tx, operation.productionJobId, false)) > 0
      ) {
        throw new AppException(ErrorCode.E210, HttpStatus.BAD_REQUEST);
      }

      await tx
        .update(productionJobOperations)
        .set({
          completedDate: lockedOperation.completedDate ?? vnToday(),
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

      await syncJobStatus(tx, operation.productionJobId, payload.userId);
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

      assertJobInProgress(await lockJobStatus(tx, operation.productionJobId));

      if (!lockedOperation.manualClosedAt) {
        throw new AppException(ErrorCode.E366, HttpStatus.CONFLICT);
      }

      await this.assertSuccessorsNotReportedSince(
        tx,
        lockedOperation.successorId,
        lockedOperation.manualClosedAt,
      );

      const plannedQuantity = operation.bomItem.plannedQuantity;
      const isCompleted = isCompletedByQuantity(
        lockedOperation.completedQuantity,
        { ...operation.productionJob, plannedQuantity },
      );

      await tx
        .update(productionJobOperations)
        .set({
          manualClosedAt: null,
          manualClosedBy: null,
          manualCloseReason: null,
          completedDate: isCompleted ? lockedOperation.completedDate : null,
        })
        .where(eq(productionJobOperations.id, jobOperationId));

      await this.insertLog(
        tx,
        operation.productionJobId,
        ProductionJobLogAction.OPERATION_REOPENED,
        `Mở lại công đoạn "${operation.name}" đã đóng tay (đạt ${lockedOperation.completedQuantity}/${plannedQuantity})`,
        payload.userId,
      );

      await syncJobStatus(tx, operation.productionJobId, payload.userId);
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

  private async canCloseWithoutReason(
    tx: DbTransaction,
    operation: {
      id: string;
      bomItem: { plannedQuantity: number };
      productionJob: {
        id: string;
        usesNgThreshold: boolean;
        ngPercent: number;
      };
    },
    lockedOperation: { completedQuantity: number },
  ): Promise<boolean> {
    const inputQuantities = await getOperationInputQuantities(
      tx,
      operation.productionJob.id,
    );
    const reachableQuantity = Math.min(
      getRequiredQuantity({
        ...operation.productionJob,
        plannedQuantity: operation.bomItem.plannedQuantity,
      }),
      roundDecimal(inputQuantities.get(operation.id) ?? 0),
    );
    const completedQuantity = roundDecimal(lockedOperation.completedQuantity);

    return completedQuantity > 0 && completedQuantity >= reachableQuantity;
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

  private async assertNoOpenNcr(
    tx: DbTransaction,
    jobOperationId: string,
  ): Promise<void> {
    const [openNcr] = await tx
      .select({ id: ncrs.id })
      .from(ncrs)
      .where(
        and(
          eq(ncrs.productionJobOperationId, jobOperationId),
          notInArray(ncrs.status, [NcrStatus.CLOSED, NcrStatus.PENDING_QC]),
        ),
      )
      .limit(1);

    if (openNcr) {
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

    const [outstandingItem] = await tx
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

    if (outstandingItem) {
      throw new AppException(ErrorCode.E395, HttpStatus.CONFLICT);
    }
  }

  private async lockOperation(tx: DbTransaction, jobOperationId: string) {
    const [operation] = await tx
      .select()
      .from(productionJobOperations)
      .where(eq(productionJobOperations.id, jobOperationId))
      .for('no key update');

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
