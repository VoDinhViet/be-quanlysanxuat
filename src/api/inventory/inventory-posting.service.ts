import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, sql } from 'drizzle-orm';

import { roundDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  inventoryBalances,
  InventoryReferenceType,
  inventoryTransactions,
  InventoryTransactionType,
  StockQualityStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { getInventoryBalancesForUpdate } from './item-stock.query.js';

export interface InventoryPostingLine {
  itemId: string;
  signedQuantity: number;
  type: InventoryTransactionType;
  orderItemId?: string | null;
  qualityStatus?: StockQualityStatus;
}

export interface InventoryPostingContext {
  referenceType: InventoryReferenceType;
  referenceId: string;
  transactionDate: Date;
  createdBy: string;
}

export interface PostDocumentInput extends InventoryPostingContext {
  lines: InventoryPostingLine[];
}

export type ReverseDocumentInput = InventoryPostingContext;

type BalanceDelta = {
  itemId: string;
  qualityStatus: StockQualityStatus;
  quantity: number;
};

function computeBalanceDeltas(
  balances: BalanceDelta[],
  lines: {
    itemId: string;
    qualityStatus: StockQualityStatus;
    signedQuantity: number;
  }[],
): BalanceDelta[] {
  const keyOf = (itemId: string, qualityStatus: StockQualityStatus) =>
    `${itemId}:${qualityStatus}`;
  const lockedQuantityByKey = new Map(
    balances.map((balance) => [
      keyOf(balance.itemId, balance.qualityStatus),
      balance.quantity,
    ]),
  );
  const deltaByKey = new Map<string, BalanceDelta>();

  for (const line of lines) {
    const key = keyOf(line.itemId, line.qualityStatus);
    const delta = deltaByKey.get(key) ?? {
      itemId: line.itemId,
      qualityStatus: line.qualityStatus,
      quantity: 0,
    };
    delta.quantity = roundDecimal(delta.quantity + line.signedQuantity);
    deltaByKey.set(key, delta);

    if (
      roundDecimal((lockedQuantityByKey.get(key) ?? 0) + delta.quantity) < 0
    ) {
      throw new AppException(ErrorCode.E106, HttpStatus.CONFLICT);
    }
  }

  return [...deltaByKey.values()].filter((delta) => delta.quantity !== 0);
}

@Injectable()
export class InventoryPostingService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async postDocument(
    tx: DbTransaction,
    document: PostDocumentInput,
  ): Promise<void> {
    await this.applyLines(tx, document, document.lines);
  }

  async reverseDocument(
    tx: DbTransaction,
    document: ReverseDocumentInput,
  ): Promise<void> {
    const originalTransactions = await tx.query.inventoryTransactions.findMany({
      where: {
        referenceType: document.referenceType,
        referenceId: document.referenceId,
      },
    });

    await this.applyLines(
      tx,
      document,
      originalTransactions.map((originalTransaction) => {
        const signedQuantity = -originalTransaction.quantity;

        return {
          itemId: originalTransaction.itemId,
          signedQuantity,
          type:
            signedQuantity > 0
              ? InventoryTransactionType.ADJUSTMENT_IN
              : InventoryTransactionType.ADJUSTMENT_OUT,
          orderItemId: originalTransaction.orderItemId,
          qualityStatus: originalTransaction.qualityStatus,
        };
      }),
    );
  }

  private async applyLines(
    tx: DbTransaction,
    context: InventoryPostingContext,
    lines: InventoryPostingLine[],
  ): Promise<void> {
    if (!lines.length) {
      return;
    }

    const postingLines = lines.map((line) => ({
      ...line,
      qualityStatus: line.qualityStatus ?? StockQualityStatus.OK,
    }));
    const balances = await getInventoryBalancesForUpdate(tx, [
      ...new Set(postingLines.map((line) => line.itemId)),
    ]);
    const balanceDeltas = computeBalanceDeltas(balances, postingLines);

    const increases = balanceDeltas.filter((delta) => delta.quantity > 0);
    const decreases = balanceDeltas.filter((delta) => delta.quantity < 0);

    if (increases.length) {
      await tx
        .insert(inventoryBalances)
        .values(increases)
        .onConflictDoUpdate({
          target: [inventoryBalances.itemId, inventoryBalances.qualityStatus],
          set: {
            quantity: sql`${inventoryBalances.quantity} + excluded.quantity`,
          },
        });
    }

    for (const decrease of decreases) {
      await tx
        .update(inventoryBalances)
        .set({
          quantity: sql`${inventoryBalances.quantity} + ${decrease.quantity}`,
        })
        .where(
          and(
            eq(inventoryBalances.itemId, decrease.itemId),
            eq(inventoryBalances.qualityStatus, decrease.qualityStatus),
          ),
        );
    }

    await tx.insert(inventoryTransactions).values(
      postingLines.map((line) => ({
        itemId: line.itemId,
        qualityStatus: line.qualityStatus,
        type: line.type,
        quantity: line.signedQuantity,
        referenceType: context.referenceType,
        referenceId: context.referenceId,
        orderItemId: line.orderItemId,
        transactionDate: context.transactionDate,
        createdBy: context.createdBy,
      })),
    );
  }
}
