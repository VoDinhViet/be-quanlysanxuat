import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, eq, inArray, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { vnZone } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  inventoryReceipts,
  InventoryReferenceType,
  InventoryTransactionType,
  items,
  outsourcingOrderItems,
  outsourcingReceiptItems,
  purchaseOrders,
  QualityInspectionType,
  qualityInspectionResults,
  qualityInspections,
  supplierReturnFiles,
  supplierReturns,
  type SupplierReturnSelect,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { FilesService } from '../files/files.service.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { PaymentRequestItemsService } from '../payment-requests/payment-request-items.service.js';
import { completeIqcAfterSupplierReturn } from '../iqc/iqc.write.js';
import { recomputeOutsourcingOrderStatus } from '../outsourcing-orders/outsourcing-orders.query.js';
import { recomputeOutsourcedOperationProgress } from '../production-jobs/production-jobs.query.js';
import type { GetSupplierReturnsReq } from './schemas/get-supplier-returns.req.schema.js';
import type { PostSupplierReturnReq } from './schemas/post-supplier-return.req.schema.js';
import type { UpdateSupplierReturnReq } from './schemas/update-supplier-return.req.schema.js';
import { z } from 'zod';
import {
  pageSupplierReturnResSchema,
  type PageSupplierReturnRes,
} from './schemas/page-supplier-return.res.schema.js';
import {
  supplierReturnResSchema,
  type SupplierReturnRes,
} from './schemas/supplier-return.res.schema.js';

@Injectable()
export class SupplierReturnsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly inventoryPostingService: InventoryPostingService,
    private readonly filesService: FilesService,
    private readonly paymentRequestItemsService: PaymentRequestItemsService,
  ) {}

  async getSupplierReturns(
    query: GetSupplierReturnsReq,
  ): Promise<OffsetPaginatedDto<PageSupplierReturnRes>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const supplyKeyword = query.supplyKeyword
      ? containsPattern(query.supplyKeyword)
      : undefined;
    const poKeyword = query.poCode ? containsPattern(query.poCode) : undefined;
    const nkKeyword = query.nkCode ? containsPattern(query.nkCode) : undefined;

    // `findMany` đặt bí danh cho bảng gốc nên các bộ lọc dùng truy vấn con độc lập trả về id,
    // không dùng `exists` tương quan với `supplierReturns`.
    const filtersOf = (table: typeof supplierReturns) =>
      and(
        keyword ? unaccentILike(table.code, keyword) : undefined,
        query.supplierId ? eq(table.supplierId, query.supplierId) : undefined,
        query.status ? eq(table.status, query.status) : undefined,
        query.iqcCode
          ? inArray(
              table.qualityInspectionId,
              this.db
                .select({ id: qualityInspections.id })
                .from(qualityInspections)
                .where(
                  and(
                    eq(
                      qualityInspections.inspectionType,
                      QualityInspectionType.IQC,
                    ),
                    unaccentILike(
                      qualityInspections.inspectionNo,
                      containsPattern(query.iqcCode),
                    ),
                  ),
                ),
            )
          : undefined,
        supplyKeyword
          ? or(
              unaccentILike(table.itemCode, supplyKeyword),
              unaccentILike(table.itemName, supplyKeyword),
              inArray(
                table.itemId,
                this.db
                  .select({ id: items.id })
                  .from(items)
                  .where(
                    or(
                      unaccentILike(items.name, supplyKeyword),
                      unaccentILike(items.code, supplyKeyword),
                    ),
                  ),
              ),
            )
          : undefined,
        poKeyword
          ? inArray(
              table.purchaseOrderId,
              this.db
                .select({ id: purchaseOrders.id })
                .from(purchaseOrders)
                .where(unaccentILike(purchaseOrders.code, poKeyword)),
            )
          : undefined,
        nkKeyword
          ? inArray(
              table.inventoryReceiptId,
              this.db
                .select({ id: inventoryReceipts.id })
                .from(inventoryReceipts)
                .where(unaccentILike(inventoryReceipts.code, nkKeyword)),
            )
          : undefined,
      );

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.supplierReturns.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: query.limit,
        offset: getOffset(query),
        orderBy: { createdAt: 'desc' },
        with: {
          item: { with: { unit: true } },
          supplier: true,
          purchaseOrder: true,
          inventoryReceipt: true,
          outsourcingReceipt: true,
          qualityInspection: true,
          creatorBy: true,
        },
      }),
      this.db
        .select({ total: count() })
        .from(supplierReturns)
        .where(filtersOf(supplierReturns)),
    ]);

    return new OffsetPaginatedDto(
      z.array(pageSupplierReturnResSchema).parse(
        entities.map((entity) => ({
          ...entity,
          ...this.resolveItemSnapshot(entity),
          iqc: this.toIqcRef(entity.qualityInspection),
        })),
      ),
      new OffsetPaginationDto(total, query),
    );
  }

  /** Cột snapshot chỉ được ghi ở nhánh OS-IN (`createFromIqcDisposition`); phiếu trả từ kho vẫn
   * đọc mã/tên qua `item` sống — gộp về một cặp field cho FE, cùng quy tắc `IqcService`. */
  private resolveItemSnapshot(supplierReturn: {
    itemCode: string | null;
    itemName: string | null;
    item: { code: string; name: string } | null;
  }): { itemCode: string; itemName: string } {
    return {
      itemCode: supplierReturn.item?.code ?? supplierReturn.itemCode ?? '',
      itemName: supplierReturn.item?.name ?? supplierReturn.itemName ?? '',
    };
  }

  /** `iqc` trả dạng `{id, code}` (`IqcRefRes`) cho FE; `code` lấy từ `inspectionNo` của
   * `quality_inspections`. */
  private toIqcRef(
    qualityInspection: { id: string; inspectionNo: string } | null,
  ): { id: string; code: string } | null {
    return qualityInspection
      ? { id: qualityInspection.id, code: qualityInspection.inspectionNo }
      : null;
  }

  async getSupplierReturn(
    supplierReturnId: string,
  ): Promise<SupplierReturnRes> {
    const supplierReturn = await this.db.query.supplierReturns.findFirst({
      where: { id: supplierReturnId },
      with: {
        item: { with: { unit: true } },
        supplier: true,
        purchaseOrder: true,
        inventoryReceipt: true,
        outsourcingReceipt: true,
        qualityInspection: true,
        creatorBy: true,
        posterBy: true,
        qualityInspectionResult: true,
        files: { with: { file: true } },
      },
    });

    if (!supplierReturn) {
      throw new AppException(ErrorCode.E137, HttpStatus.NOT_FOUND);
    }

    return supplierReturnResSchema.parse({
      ...supplierReturn,
      ...this.resolveItemSnapshot(supplierReturn),
      iqc: this.toIqcRef(supplierReturn.qualityInspection),
      returnReason:
        supplierReturn.note !== null
          ? supplierReturn.note
          : (supplierReturn.qualityInspectionResult?.dispositionNote ?? null),
      files: supplierReturn.files.map((row) => row.file),
    });
  }

  async updateSupplierReturn(
    supplierReturnId: string,
    body: UpdateSupplierReturnReq,
  ): Promise<SupplierReturnRes> {
    const supplierReturn = await this.db.query.supplierReturns.findFirst({
      where: { id: supplierReturnId },
    });

    if (!supplierReturn) {
      throw new AppException(ErrorCode.E137, HttpStatus.NOT_FOUND);
    }

    if (supplierReturn.status !== InventoryDocumentStatus.DRAFT) {
      throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
    }

    const note =
      body.returnReason === undefined
        ? supplierReturn.note
        : body.returnReason?.trim() || null;

    await this.db.transaction(async (tx) => {
      if (supplierReturn.qualityInspectionResultId) {
        await tx
          .update(qualityInspectionResults)
          .set({ dispositionNote: note })
          .where(
            eq(
              qualityInspectionResults.id,
              supplierReturn.qualityInspectionResultId,
            ),
          );
      }

      if (supplierReturn.qualityInspectionId) {
        await tx
          .update(qualityInspections)
          .set({ dispositionNote: note })
          .where(eq(qualityInspections.id, supplierReturn.qualityInspectionId));
      }

      await tx
        .update(supplierReturns)
        .set({ note })
        .where(eq(supplierReturns.id, supplierReturnId));
    });

    return this.getSupplierReturn(supplierReturnId);
  }

  /** Tự sinh phiếu `DRAFT` — gọi bởi `IqcService.confirmIqc` khi QC chọn disposition SORT/RETURN,
   *  ngay sau khi dòng IQC chuyển `WAITING_RETURN`. Bắt buộc dùng `tx` của `confirmIqc`, không mở
   *  transaction riêng. Xem `docs/CODEMAPS/inventory.md`. */
  async createFromIqcDisposition(
    tx: DbTransaction,
    params: {
      qualityInspectionId: string;
      qualityInspectionResultId: string;
      supplierId: string;
      itemId: string | null;
      itemCode: string | null;
      itemName: string | null;
      quantity: number;
      purchaseOrderId: string | null;
      inventoryReceiptId: string | null;
      inventoryReceiptItemId: string | null;
      outsourcingReceiptId: string | null;
      outsourcingReceiptItemId: string | null;
      returnDate: Date;
      userId: string;
    },
  ): Promise<void> {
    const year = vnZone(params.returnDate).getFullYear();
    const code = await generateDocumentCode(
      tx,
      DocumentType.SUPPLIER_RETURN,
      year,
    );

    await tx.insert(supplierReturns).values({
      code,
      supplierId: params.supplierId,
      itemId: params.itemId,
      itemCode: params.itemCode,
      itemName: params.itemName,
      quantity: params.quantity,
      purchaseOrderId: params.purchaseOrderId,
      inventoryReceiptId: params.inventoryReceiptId,
      inventoryReceiptItemId: params.inventoryReceiptItemId,
      outsourcingReceiptId: params.outsourcingReceiptId,
      outsourcingReceiptItemId: params.outsourcingReceiptItemId,
      qualityInspectionId: params.qualityInspectionId,
      qualityInspectionResultId: params.qualityInspectionResultId,
      qcInspectionType: QualityInspectionType.IQC,
      returnDate: params.returnDate,
      status: InventoryDocumentStatus.DRAFT,
      createdBy: params.userId,
    });
  }

  /** `DRAFT → POSTED` — kho xác nhận đã xuất hàng trả NCC.
   *
   *  Rules (cùng một transaction):
   *  - Trừ tồn qua `InventoryPostingService`, trừ khi `shouldPostStock` trả `false`.
   *  - Phiếu sinh từ OS-IN: recompute `status` OS-OUT + tiến độ công đoạn
   *    (`recomputeAffectedOutsourcing`).
   *  - Hoàn tất dòng IQC liên kết (`completeIqcAfterSupplierReturn`).
   *  - `body.note`/`fileIds` là bằng chứng xuất trả, không ảnh hưởng transition.
   *
   *  Xem `docs/CODEMAPS/inventory.md`. */
  async postSupplierReturn(
    supplierReturnId: string,
    body: PostSupplierReturnReq,
    userId: string,
  ): Promise<void> {
    if (body.fileIds?.length) {
      await this.filesService.linkFiles(body.fileIds);
    }

    await this.db.transaction(async (tx) => {
      const supplierReturn = await this.getSupplierReturnForUpdate(
        tx,
        supplierReturnId,
      );

      if (supplierReturn.status !== InventoryDocumentStatus.DRAFT) {
        throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
      }

      if (await this.shouldPostStock(tx, supplierReturn)) {
        await this.inventoryPostingService.postDocument(tx, {
          referenceType: InventoryReferenceType.SUPPLIER_RETURN,
          referenceId: supplierReturn.id,
          transactionDate: supplierReturn.returnDate,
          createdBy: userId,
          lines: [
            {
              // `shouldPostStock` đã loại nhánh OS-IN (nơi duy nhất `itemId` có thể NULL).
              itemId: supplierReturn.itemId!,
              signedQuantity: -supplierReturn.quantity,
              type: InventoryTransactionType.ISSUE,
            },
          ],
        });
      }

      await tx
        .update(supplierReturns)
        .set({
          status: InventoryDocumentStatus.POSTED,
          postedBy: userId,
          postedAt: new Date(),
          postNote: body.note ?? null,
        })
        .where(eq(supplierReturns.id, supplierReturnId));

      // Sau khi phiếu đã `POSTED` thì SL còn được thanh toán mới tính đúng.
      if (supplierReturn.inventoryReceiptItemId) {
        await this.paymentRequestItemsService.absorbReceiptLineDecrease(
          tx,
          supplierReturn.inventoryReceiptItemId,
          userId,
          'Giảm SL do trả hàng NCC',
        );
      }

      if (body.fileIds?.length) {
        await tx.insert(supplierReturnFiles).values(
          body.fileIds.map((fileId) => ({
            supplierReturnId,
            fileId,
          })),
        );
      }

      if (supplierReturn.outsourcingReceiptItemId) {
        await this.recomputeAffectedOutsourcing(
          tx,
          supplierReturn.outsourcingReceiptItemId,
        );
      }

      if (supplierReturn.qualityInspectionId) {
        await completeIqcAfterSupplierReturn(
          tx,
          supplierReturn.qualityInspectionId,
          userId,
        );
      }
    });
  }

  /** Phiếu trả sinh từ OS-IN vừa `POSTED`: SL nhận của OS-OUT nguồn và tiến độ công đoạn
   *  `OUTSOURCE` nguồn giờ đã trừ SL trả này (`receivedQuantityByOrderIdSubquery`), nên `status`
   *  OS-OUT và `completedQuantity` công đoạn đang lưu có thể lỗi thời (`COMPLETED` dù đã lùi về
   *  `PARTIAL`/`SENT`). Khoá đúng 1 dòng OS-IN qua FK `outsourcingReceiptItemId`; bỏ qua công
   *  đoạn đã hard-delete (`productionJobOperationId` là NULL). */
  private async recomputeAffectedOutsourcing(
    tx: DbTransaction,
    outsourcingReceiptItemId: string,
  ): Promise<void> {
    const affectedOrderItems = await tx
      .select({
        outsourcingOrderId: outsourcingOrderItems.outsourcingOrderId,
        productionJobOperationId:
          outsourcingOrderItems.productionJobOperationId,
      })
      .from(outsourcingReceiptItems)
      .innerJoin(
        outsourcingOrderItems,
        eq(
          outsourcingOrderItems.id,
          outsourcingReceiptItems.outsourcingOrderItemId,
        ),
      )
      .where(eq(outsourcingReceiptItems.id, outsourcingReceiptItemId));

    const outsourcingOrderIds = [
      ...new Set(affectedOrderItems.map((row) => row.outsourcingOrderId)),
    ];
    for (const outsourcingOrderId of outsourcingOrderIds) {
      await recomputeOutsourcingOrderStatus(tx, outsourcingOrderId);
    }

    const productionJobOperationIds = [
      ...new Set(
        affectedOrderItems
          .map((row) => row.productionJobOperationId)
          .filter((id): id is string => id !== null),
      ),
    ];
    for (const productionJobOperationId of productionJobOperationIds) {
      await recomputeOutsourcedOperationProgress(tx, productionJobOperationId);
    }
  }

  /** Hai ca bỏ qua trừ tồn, còn lại luôn trừ:
   *  1. Phiếu nhập gốc chưa `POSTED` — IQC chạy trước khi phiếu nhập ghi tồn (`PENDING_IQC`/
   *     `IQC_COMPLETED` chưa đụng `inventory_balances`), trừ vào đó sẽ ra âm giả (`E106`) hoặc trừ
   *     nhầm tồn của lô khác. `postInventoryReceipt` tự bù trừ số đã trả `POSTED`
   *     (`getReturnedQuantityByReceiptItemId`) nên không ghi thừa tồn.
   *  2. Sinh từ IQC của OS-IN (`outsourcingReceiptId` có giá trị) — hàng đó chưa từng vào tồn
   *     (gia công ngoài không ghi `inventory_balances`), trừ vào cũng ra âm giả.
   *  Không có phiếu nhập/OS-IN liên quan (IQC tạo tay) → luôn trừ tồn. */
  private async shouldPostStock(
    tx: DbTransaction,
    supplierReturn: Pick<
      SupplierReturnSelect,
      'inventoryReceiptId' | 'outsourcingReceiptId'
    >,
  ): Promise<boolean> {
    if (supplierReturn.outsourcingReceiptId) {
      return false;
    }

    if (!supplierReturn.inventoryReceiptId) {
      return true;
    }

    const inventoryReceipt = await tx.query.inventoryReceipts.findFirst({
      columns: { status: true },
      where: { id: supplierReturn.inventoryReceiptId },
    });

    return inventoryReceipt?.status === InventoryDocumentStatus.POSTED;
  }

  /** Khoá dòng phiếu (`FOR UPDATE`) rồi trả về — chỉ gọi trong transaction, để hai `post` đồng
   *  thời không trừ tồn hai lần (cùng khuôn `InventoryIssuesService.getInventoryIssueForUpdate`). */
  private async getSupplierReturnForUpdate(
    tx: DbTransaction,
    supplierReturnId: string,
  ) {
    const [supplierReturn] = await tx
      .select()
      .from(supplierReturns)
      .where(eq(supplierReturns.id, supplierReturnId))
      .for('update');

    if (!supplierReturn) {
      throw new AppException(ErrorCode.E137, HttpStatus.NOT_FOUND);
    }

    return supplierReturn;
  }
}
