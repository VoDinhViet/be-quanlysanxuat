import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  PurchaseRequestStatus,
  purchaseRequestItems,
  purchaseRequests,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  orderedQuantitySubquery,
  receivedQuantitySubquery,
} from '../purchase-ledger/purchase-ledger.query.js';
import type { ArchivePurchaseRequestReq } from './schemas/archive-purchase-request.req.schema.js';
import { findBlockingDocuments } from './purchase-requests.archive.query.js';

/** Lưu trữ đề xuất mua hàng: ẩn phiếu khỏi các màn đang dùng mà không đổi `status`. Đề xuất
 * `APPROVED` còn dòng chưa xong thì các dòng đó bị đánh "Không mua" cùng lúc, nên sổ mua hàng,
 * báo giá và danh sách PR treo (đều bỏ dòng `cancelledAt`) tự đúng mà không phải sửa. */
@Injectable()
export class PurchaseRequestsArchiveService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Rules:
   * - Chờ duyệt không lưu trữ được (`E361`); phiếu đã lưu trữ rồi thì `E360`.
   * - Đã duyệt chỉ lưu trữ khi không còn dòng trong báo giá Nháp/Chờ duyệt hoặc đơn đặt hàng chưa
   *   huỷ, chưa đóng sớm (`E362`).
   * - Dòng Hoàn thành (đặt đủ và nhận đủ) giữ nguyên, các dòng còn lại bị đánh "Không mua" với
   *   lý do lưu trữ. */
  async archivePurchaseRequest(
    purchaseRequestId: string,
    body: ArchivePurchaseRequestReq,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [purchaseRequest] = await tx
        .select({
          status: purchaseRequests.status,
          archivedAt: purchaseRequests.archivedAt,
        })
        .from(purchaseRequests)
        .where(eq(purchaseRequests.id, purchaseRequestId))
        .limit(1)
        .for('update');

      if (!purchaseRequest) {
        throw new AppException(ErrorCode.E112, HttpStatus.NOT_FOUND);
      }

      if (purchaseRequest.archivedAt) {
        throw new AppException(ErrorCode.E360, HttpStatus.CONFLICT);
      }

      if (purchaseRequest.status === PurchaseRequestStatus.PENDING_APPROVAL) {
        throw new AppException(ErrorCode.E361, HttpStatus.CONFLICT);
      }

      if (purchaseRequest.status === PurchaseRequestStatus.APPROVED) {
        await this.markUnfinishedLinesNotPurchasable(
          tx,
          purchaseRequestId,
          body.reason,
          userId,
        );
      }

      await tx
        .update(purchaseRequests)
        .set({
          archivedAt: new Date(),
          archivedBy: userId,
          archiveReason: body.reason,
        })
        .where(eq(purchaseRequests.id, purchaseRequestId));
    });
  }

  /** Chỉ xoá thông tin lưu trữ. Dòng đã "Không mua" giữ nguyên; muốn mua lại thì bỏ "Không mua"
   * từng dòng như thường. */
  async unarchivePurchaseRequest(purchaseRequestId: string): Promise<void> {
    const [unarchivedPurchaseRequest] = await this.db
      .update(purchaseRequests)
      .set({ archivedAt: null, archivedBy: null, archiveReason: null })
      .where(
        and(
          eq(purchaseRequests.id, purchaseRequestId),
          isNotNull(purchaseRequests.archivedAt),
        ),
      )
      .returning({ id: purchaseRequests.id });

    if (unarchivedPurchaseRequest) {
      return;
    }

    const purchaseRequest = await this.db.query.purchaseRequests.findFirst({
      columns: { id: true },
      where: { id: purchaseRequestId },
    });

    throw purchaseRequest
      ? new AppException(ErrorCode.E363, HttpStatus.CONFLICT)
      : new AppException(ErrorCode.E112, HttpStatus.NOT_FOUND);
  }

  private async markUnfinishedLinesNotPurchasable(
    tx: DbTransaction,
    purchaseRequestId: string,
    reason: string,
    userId: string,
  ): Promise<void> {
    const blockingDocuments = await findBlockingDocuments(
      tx,
      purchaseRequestId,
    );

    if (blockingDocuments.length > 0) {
      throw new AppException(ErrorCode.E362, HttpStatus.CONFLICT);
    }

    const orderedAgg = orderedQuantitySubquery(tx);
    const receivedAgg = receivedQuantitySubquery(tx);

    // Cùng định nghĩa "Hoàn thành" với sổ mua hàng (`PurchaseLedgerService.buildLedgerStatus`).
    const unfinishedLines = await tx
      .select({ id: purchaseRequestItems.id })
      .from(purchaseRequestItems)
      .leftJoin(
        orderedAgg,
        eq(orderedAgg.purchaseRequestItemId, purchaseRequestItems.id),
      )
      .leftJoin(
        receivedAgg,
        eq(receivedAgg.purchaseRequestItemId, purchaseRequestItems.id),
      )
      .where(
        and(
          eq(purchaseRequestItems.purchaseRequestId, purchaseRequestId),
          isNull(purchaseRequestItems.cancelledAt),
          sql`not (
            coalesce(${orderedAgg.orderedQuantity}, 0) >= ${purchaseRequestItems.quantity}
            and coalesce(${receivedAgg.receivedQuantity}, 0) >= coalesce(${orderedAgg.orderedQuantity}, 0)
          )`,
        ),
      );

    if (unfinishedLines.length === 0) {
      return;
    }

    await tx
      .update(purchaseRequestItems)
      .set({
        cancelledAt: new Date(),
        cancelledBy: userId,
        cancellationReason: reason,
      })
      .where(
        inArray(
          purchaseRequestItems.id,
          unfinishedLines.map((line) => line.id),
        ),
      );
  }
}
