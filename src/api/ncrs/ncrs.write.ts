import { HttpStatus } from '@nestjs/common';
import { and, eq, gte, sql } from 'drizzle-orm';

import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { vnZone } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { DbTransaction } from '../../database/database.type.js';
import {
  ncrLogs,
  NcrLogAction,
  NcrOriginType,
  ncrs,
  NcrStatus,
  NcrType,
  productionJobOperations,
  productionJobs,
  ProductionOrderNcrAction,
  ProductionOrderStatus,
  productionOrders,
  qualityInspections,
  StockQualityStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';

type CreateNcrFromOqcInput = {
  qualityInspectionId: string;
  productionJobId: string;
  ngQty: number;
  defectDescription: string | null;
  userId: string;
};

export async function createNcrFromOqc(
  tx: DbTransaction,
  input: CreateNcrFromOqcInput,
): Promise<void> {
  const [job] = await tx
    .select({
      itemId: productionJobs.itemId,
      orderId: productionOrders.orderId,
    })
    .from(productionJobs)
    .innerJoin(
      productionOrders,
      eq(productionOrders.id, productionJobs.productionOrderId),
    )
    .where(eq(productionJobs.id, input.productionJobId));

  if (!job) {
    return;
  }

  const [inspection] = await tx
    .select({ parentNcrId: qualityInspections.ncrId })
    .from(qualityInspections)
    .where(eq(qualityInspections.id, input.qualityInspectionId));

  const code = await generateNcrCode(tx, new Date());
  const [ncr] = await tx
    .insert(ncrs)
    .values({
      code,
      type: NcrType.INTERNAL,
      originType: NcrOriginType.OQC,
      qualityInspectionId: input.qualityInspectionId,
      productionJobId: input.productionJobId,
      parentNcrId: inspection?.parentNcrId,
      itemId: job.itemId,
      orderId: job.orderId,
      ngQty: input.ngQty,
      defectDescription: input.defectDescription,
      createdBy: input.userId,
    })
    .returning({ id: ncrs.id });

  await tx.insert(ncrLogs).values({
    ncrId: ncr.id,
    action: NcrLogAction.CREATED,
    content: 'Tự sinh từ OQC sàng lọc',
    performedBy: input.userId,
  });
}

type CreateNcrFromReceiptShortageInput = {
  inventoryReceiptId: string;
  productionJobId: string;
  shortageQty: number;
  qualityStatus: StockQualityStatus;
  defectDescription: string;
  userId: string;
};

export async function createNcrFromReceiptShortage(
  tx: DbTransaction,
  input: CreateNcrFromReceiptShortageInput,
): Promise<void> {
  const [job] = await tx
    .select({
      itemId: productionJobs.itemId,
      orderId: productionOrders.orderId,
    })
    .from(productionJobs)
    .innerJoin(
      productionOrders,
      eq(productionOrders.id, productionJobs.productionOrderId),
    )
    .where(eq(productionJobs.id, input.productionJobId));

  if (!job) {
    return;
  }

  const code = await generateNcrCode(tx, new Date());
  const [ncr] = await tx
    .insert(ncrs)
    .values({
      code,
      type: NcrType.INTERNAL,
      originType: NcrOriginType.RECEIPT,
      inventoryReceiptId: input.inventoryReceiptId,
      productionJobId: input.productionJobId,
      itemId: job.itemId,
      orderId: job.orderId,
      ngQty: input.shortageQty,
      qualityStatus: input.qualityStatus,
      defectDescription: input.defectDescription,
      createdBy: input.userId,
    })
    .returning({ id: ncrs.id });

  await tx.insert(ncrLogs).values({
    ncrId: ncr.id,
    action: NcrLogAction.CREATED,
    content: 'Tự sinh từ phiếu nhập kho thành phẩm đếm thiếu',
    performedBy: input.userId,
  });
}

export async function generateNcrCode(
  tx: DbTransaction,
  date: Date,
): Promise<string> {
  const year = vnZone(date).getFullYear();

  return generateDocumentCode(tx, DocumentType.NCR, year);
}

async function closeNcr(
  tx: DbTransaction,
  ncrId: string,
  fromStatus: NcrStatus,
  content: string,
  userId: string | null,
): Promise<void> {
  const [closedNcr] = await tx
    .update(ncrs)
    .set({ status: NcrStatus.CLOSED, closedAt: new Date() })
    .where(and(eq(ncrs.id, ncrId), eq(ncrs.status, fromStatus)))
    .returning({ id: ncrs.id });

  if (closedNcr) {
    await tx.insert(ncrLogs).values({
      ncrId,
      action: NcrLogAction.CLOSED,
      content,
      performedBy: userId,
    });
  }
}

export async function closeNcrAfterOqc(
  tx: DbTransaction,
  qualityInspectionId: string,
  userId: string,
): Promise<void> {
  const [inspection] = await tx
    .select({ ncrId: qualityInspections.ncrId })
    .from(qualityInspections)
    .where(eq(qualityInspections.id, qualityInspectionId));

  if (inspection?.ncrId) {
    await closeNcr(
      tx,
      inspection.ncrId,
      NcrStatus.PENDING_QC,
      'OQC lại đã xong — đóng NCR',
      userId,
    );
  }
}

export async function closeNcrIfProductionOrdersDone(
  tx: DbTransaction,
  ncrId: string,
  userId: string | null,
): Promise<void> {
  const [ncr] = await tx
    .select({
      reworkQty: ncrs.reworkQty,
      remakeQty: ncrs.remakeQty,
      returnedQty: ncrs.returnedQty,
    })
    .from(ncrs)
    .where(eq(ncrs.id, ncrId));
  if (!ncr) {
    return;
  }

  const ncrProductionOrders = await tx
    .select({ status: productionOrders.status })
    .from(productionOrders)
    .where(eq(productionOrders.ncrId, ncrId));

  const requiredCount =
    (ncr.reworkQty > 0 ? 1 : 0) + (ncr.remakeQty > 0 ? 1 : 0);
  const doneCount = ncrProductionOrders.filter(
    (productionOrder) =>
      productionOrder.status === ProductionOrderStatus.COMPLETED,
  ).length;
  if (doneCount < requiredCount) {
    return;
  }

  let content = 'LSX phụ đã hoàn thành — đóng NCR';
  if (ncr.remakeQty > 0 && ncr.returnedQty < ncr.remakeQty) {
    content = `${content} (làm mới mới trả ${ncr.returnedQty} / ${ncr.remakeQty})`;
  }

  await closeNcr(tx, ncrId, NcrStatus.IN_PROGRESS, content, userId);
}

export async function returnRemadeQuantity(
  tx: DbTransaction,
  operation: { id: string; productionJobId: string },
  quantity: number,
  userId: string,
): Promise<void> {
  const [ncr] = await tx
    .select({
      id: ncrs.id,
      ngOperationId: ncrs.productionJobOperationId,
    })
    .from(productionJobs)
    .innerJoin(
      productionOrders,
      eq(productionOrders.id, productionJobs.productionOrderId),
    )
    .innerJoin(ncrs, eq(ncrs.id, productionOrders.ncrId))
    .where(
      and(
        eq(productionJobs.id, operation.productionJobId),
        eq(productionOrders.ncrAction, ProductionOrderNcrAction.REMAKE),
        eq(ncrs.originType, NcrOriginType.OPERATION),
      ),
    );
  if (!ncr?.ngOperationId) {
    return;
  }

  const [{ completedQuantity }] = await tx
    .select({ completedQuantity: productionJobOperations.completedQuantity })
    .from(productionJobOperations)
    .where(eq(productionJobOperations.id, operation.id));
  const predecessors = await tx
    .select({ completedQuantity: productionJobOperations.completedQuantity })
    .from(productionJobOperations)
    .where(eq(productionJobOperations.successorId, operation.id));
  if (
    predecessors.some(
      (predecessor) => completedQuantity > predecessor.completedQuantity,
    )
  ) {
    throw new AppException(
      ErrorCode.E376,
      HttpStatus.BAD_REQUEST,
      'SL đạt không được vượt SL đạt của bước đứng trước.',
    );
  }

  const returnedOperations = await tx
    .update(productionJobOperations)
    .set({
      completedQuantity: sql`${productionJobOperations.completedQuantity} + ${quantity}`,
      rejectedQuantity: sql`${productionJobOperations.rejectedQuantity} - ${quantity}`,
    })
    .where(
      and(
        eq(productionJobOperations.id, ncr.ngOperationId),
        gte(productionJobOperations.rejectedQuantity, quantity),
      ),
    )
    .returning({ id: productionJobOperations.id });
  if (!returnedOperations.length) {
    throw new AppException(ErrorCode.E379, HttpStatus.BAD_REQUEST);
  }

  const [updatedNcr] = await tx
    .update(ncrs)
    .set({ returnedQty: sql`${ncrs.returnedQty} + ${quantity}` })
    .where(eq(ncrs.id, ncr.id))
    .returning({ returnedQty: ncrs.returnedQty, remakeQty: ncrs.remakeQty });

  await tx.insert(ncrLogs).values({
    ncrId: ncr.id,
    action: NcrLogAction.UPDATED,
    content: `Cộng lại Job gốc ${quantity} cụm làm mới (đã trả ${updatedNcr.returnedQty} / ${updatedNcr.remakeQty})`,
    performedBy: userId,
  });
}
