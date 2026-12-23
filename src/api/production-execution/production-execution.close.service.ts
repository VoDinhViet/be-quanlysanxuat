import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';

import { roundDecimal } from '../../common/utils/decimal.js';
import { vnToday } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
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

      if (usesNgThreshold) {
        await this.assertThresholdReached(tx, operation, lockedOperation);
      } else if (!body.reason) {
        throw new AppException(
          ErrorCode.V000,
          HttpStatus.UNPROCESSABLE_ENTITY,
          'Cần nhập lý do đóng công đoạn.',
        );
      }

      const isFinalAssembly =
        operation.bomItem.itemType === ProductionJobBomItemType.FG;

      if (
        isFinalAssembly &&
        !usesNgThreshold &&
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
      const isFullyReported = operation.productionJob.usesNgThreshold
        ? roundDecimal(
            lockedOperation.completedQuantity +
              lockedOperation.rejectedQuantity,
          ) >= (await this.getInputQuantity(tx, operation))
        : roundDecimal(lockedOperation.completedQuantity) >=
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

  private async assertThresholdReached(
    tx: DbTransaction,
    operation: {
      id: string;
      bomItem: { plannedQuantity: number };
      productionJob: { id: string; ngPercent: number };
    },
    lockedOperation: { completedQuantity: number },
  ): Promise<void> {
    const requiredQuantity = Math.min(
      roundDecimal(operation.bomItem.plannedQuantity),
      await this.getInputQuantity(tx, operation),
    );
    const completedQuantity = roundDecimal(lockedOperation.completedQuantity);

    if (completedQuantity <= 0 || completedQuantity < requiredQuantity) {
      throw new AppException(
        ErrorCode.E377,
        HttpStatus.CONFLICT,
        `SL đạt chưa chạm mức yêu cầu ${requiredQuantity} để đóng công đoạn.`,
      );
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
