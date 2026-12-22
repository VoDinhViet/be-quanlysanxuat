import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, sql } from 'drizzle-orm';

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
  /** Có dấu — dương cộng tồn, âm trừ tồn. Nơi gọi (`InventoryReceiptsService`/
   * `InventoryIssuesService`) chịu trách nhiệm gắn dấu theo loại phiếu. */
  signedQuantity: number;
  type: InventoryTransactionType;
  orderItemId?: string | null;
  /** Ngăn tồn của dòng; bỏ trống là `OK`. */
  qualityStatus?: StockQualityStatus;
}

/** Ngữ cảnh chứng từ đang ghi bút toán — dùng chung giữa `postDocument`/`reverseDocument`. */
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

/** Biến động tồn của một phiếu theo từng (mã, ngăn), bỏ ngăn có tổng bằng 0. Tồn chạy trong bộ nhớ
 * theo thứ tự dòng nên `E106` chặn đúng dòng làm tồn âm, kể cả khi dòng sau bù lại. */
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
    delta.quantity += line.signedQuantity;
    deltaByKey.set(key, delta);

    if ((lockedQuantityByKey.get(key) ?? 0) + delta.quantity < 0) {
      throw new AppException(ErrorCode.E106, HttpStatus.CONFLICT);
    }
  }

  return [...deltaByKey.values()].filter((delta) => delta.quantity !== 0);
}

/** Nơi duy nhất ghi `inventory_transactions`/`inventory_balances` — phiếu nhập, xuất, điều chỉnh
 * đều đi qua đây lúc `post`/`cancel`, để công thức tồn không bị chép ra nhiều chỗ.
 * Xem `docs/CODEMAPS/inventory.md`. */
@Injectable()
export class InventoryPostingService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Ghi mọi dòng của một phiếu trong transaction của nơi gọi, chặn tồn âm bằng `E106`.
   *
   * Rules:
   * - Khoá cả phiếu một lượt theo thứ tự (`itemId`, ngăn) trước khi áp dòng đầu tiên; khoá lần lượt
   *   theo thứ tự dòng trên phiếu thì hai phiếu cùng vật tư nhưng xếp ngược nhau sẽ deadlock. */
  async postDocument(
    tx: DbTransaction,
    document: PostDocumentInput,
  ): Promise<void> {
    await this.applyLines(tx, document, document.lines);
  }

  /** Đọc lại mọi bút toán đã sinh cho phiếu này lúc `post`, ghi bút toán **đảo dấu** (append-only —
   * không sửa/xoá bút toán cũ) để trả `inventory_balances` về như trước khi post, đúng ngăn gốc.
   * Dùng `ADJUSTMENT_IN`/`ADJUSTMENT_OUT` cho bút toán đảo bất kể loại gốc — huỷ phiếu là một bút
   * toán điều chỉnh, không phải một lượt nhập/xuất/sản xuất thật lần hai. */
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

  /** Ghi theo lô: khoá tồn một lượt, tính biến động (`computeBalanceDeltas`), rồi cộng dồn vào
   * `inventory_balances` bằng một lệnh upsert và chèn bút toán bằng một lệnh. Upsert cộng chênh
   * lệch (không ghi đè số đã đọc) nên hai phiếu tranh nhau cùng ngăn chưa có dòng tồn vẫn không
   * mất số. */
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

    // CHECK `quantity >= 0` chạy trên dòng đề xuất trước khi Postgres xét xung đột, nên delta âm
    // không đi qua upsert được. Giảm tồn dùng UPDATE: E106 đã bảo đảm dòng tồn có sẵn và đủ SL.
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
