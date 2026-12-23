import { HttpStatus } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';

import { roundDecimal } from '../../common/utils/decimal.js';
import {
  qualityQuantitiesToLines,
  type QualityQuantities,
} from '../../common/utils/quality-quantities.js';
import { vnToday } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  inventoryReceiptItems,
  inventoryReceipts,
  InventoryReceiptType,
  items,
  productionJobs,
  ReceiptStockKind,
  StockQualityStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { getReceiptShortageQtyByJobId } from '../ncrs/ncrs.query.js';
import { createNcrFromReceiptShortage } from '../ncrs/ncrs.write.js';
import {
  CONFIRMED_RECEIPT_STATUSES,
  generateReceiptCode,
} from './inventory-receipts.write.js';
import type { PostFinishedGoodsReceiptLineReq } from './schemas/post-finished-goods-receipt.req.schema.js';

async function getProductionReceiptQuantitiesForJob(
  tx: DbTransaction,
  productionJobId: string,
): Promise<QualityQuantities> {
  const [received] = await tx
    .select({
      okQty:
        sql<number>`coalesce(sum(${inventoryReceiptItems.quantity}) filter (where ${inventoryReceiptItems.qualityStatus} = ${StockQualityStatus.OK}), 0)`.mapWith(
          Number,
        ),
      ngQty:
        sql<number>`coalesce(sum(${inventoryReceiptItems.quantity}) filter (where ${inventoryReceiptItems.qualityStatus} = ${StockQualityStatus.NG}), 0)`.mapWith(
          Number,
        ),
    })
    .from(inventoryReceiptItems)
    .innerJoin(
      inventoryReceipts,
      eq(inventoryReceipts.id, inventoryReceiptItems.receiptId),
    )
    .where(
      and(
        eq(inventoryReceipts.productionJobId, productionJobId),
        eq(inventoryReceipts.receiptType, InventoryReceiptType.PRODUCTION),
        inArray(inventoryReceipts.status, CONFIRMED_RECEIPT_STATUSES),
      ),
    );

  return received;
}

export async function createProductionReceiptForJob(
  tx: DbTransaction,
  productionJobId: string,
  userId: string | null,
  targetQuantities?: QualityQuantities,
): Promise<void> {
  const [job] = await tx
    .select({
      itemId: productionJobs.itemId,
      quantity: productionJobs.quantity,
      productionOrderId: productionJobs.productionOrderId,
      unitId: items.unitId,
    })
    .from(productionJobs)
    .innerJoin(items, eq(items.id, productionJobs.itemId))
    .where(eq(productionJobs.id, productionJobId));

  if (!job) {
    return;
  }

  const [received, shortage] = await Promise.all([
    getProductionReceiptQuantitiesForJob(tx, productionJobId),
    getReceiptShortageQtyByJobId(tx, productionJobId),
  ]);
  const target = targetQuantities ?? {
    okQty: job.quantity,
    ngQty: 0,
  };
  const receiptLines = qualityQuantitiesToLines({
    okQty: roundDecimal(target.okQty - received.okQty - shortage.okQty),
    ngQty: roundDecimal(target.ngQty - received.ngQty - shortage.ngQty),
  });
  if (!receiptLines.length) {
    return;
  }

  const receiptDate = vnToday();
  const code = await generateReceiptCode(tx, receiptDate);
  const confirmedAt = new Date();

  const [inventoryReceipt] = await tx
    .insert(inventoryReceipts)
    .values({
      code,
      receiptType: InventoryReceiptType.PRODUCTION,
      stockKind: ReceiptStockKind.FINISHED_GOODS,
      receiptDate,
      productionJobId,
      productionOrderId: job.productionOrderId,
      status: InventoryDocumentStatus.PENDING_RECEIPT,
      createdBy: userId,
      confirmedBy: userId,
      confirmedAt,
    })
    .returning({ id: inventoryReceipts.id });

  await tx.insert(inventoryReceiptItems).values(
    receiptLines.map((line) => ({
      ...line,
      receiptId: inventoryReceipt.id,
      itemId: job.itemId,
      unitId: job.unitId,
    })),
  );
}

export async function applyCountedQuantities(
  tx: DbTransaction,
  inventoryReceipt: {
    id: string;
    receiptType: InventoryReceiptType;
    productionJobId: string | null;
  },
  countedLines: PostFinishedGoodsReceiptLineReq[] | undefined,
  userId: string,
): Promise<void> {
  if (
    !countedLines?.length ||
    inventoryReceipt.receiptType !== InventoryReceiptType.PRODUCTION ||
    !inventoryReceipt.productionJobId
  ) {
    return;
  }

  const receiptItems = await tx.query.inventoryReceiptItems.findMany({
    where: { receiptId: inventoryReceipt.id },
  });
  const receiptItemById = new Map(
    receiptItems.map((receiptItem) => [receiptItem.id, receiptItem]),
  );
  const countedItemIds = new Set(
    countedLines.map((countedLine) => countedLine.receiptItemId),
  );
  if (countedItemIds.size !== countedLines.length) {
    throw new AppException(ErrorCode.E100, HttpStatus.NOT_FOUND);
  }

  for (const countedLine of countedLines) {
    const receiptItem = receiptItemById.get(countedLine.receiptItemId);
    if (!receiptItem) {
      throw new AppException(ErrorCode.E100, HttpStatus.NOT_FOUND);
    }

    const shortageQuantity = roundDecimal(
      receiptItem.quantity - countedLine.actualQuantity,
    );
    if (shortageQuantity < 0) {
      throw new AppException(ErrorCode.E332, HttpStatus.BAD_REQUEST);
    }
    if (shortageQuantity === 0) {
      continue;
    }

    const shortageNote = countedLine.note?.trim();
    if (!shortageNote) {
      throw new AppException(ErrorCode.E333, HttpStatus.BAD_REQUEST);
    }

    await tx
      .update(inventoryReceiptItems)
      .set({ quantity: countedLine.actualQuantity, note: shortageNote })
      .where(eq(inventoryReceiptItems.id, receiptItem.id));

    await createNcrFromReceiptShortage(tx, {
      inventoryReceiptId: inventoryReceipt.id,
      productionJobId: inventoryReceipt.productionJobId,
      shortageQty: shortageQuantity,
      qualityStatus: receiptItem.qualityStatus,
      defectDescription: shortageNote,
      userId,
    });
  }
}
