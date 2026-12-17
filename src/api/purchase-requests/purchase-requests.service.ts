import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { format } from 'date-fns';
import {
  and,
  asc,
  count,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
} from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { hasFields } from '../../common/utils/object.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import {
  exclusiveEndOfDay,
  startOfVnDay,
  vnToday,
  vnZone,
} from '../../common/utils/time.js';
import { formatDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  files,
  ItemType,
  items,
  orders,
  productionJobs,
  productionOrders,
  PurchaseOrderStatus,
  purchaseOrderItems,
  purchaseOrders,
  purchaseQuotationItemAllocations,
  purchaseQuotationItems,
  purchaseQuotations,
  PurchaseQuotationStatus,
  PurchaseRequestStatus,
  purchaseRequestItems,
  purchaseRequests,
  units,
  users,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  FormTemplateType,
  buildFormPdfFileName,
} from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { availableQuantityByItemSubquery } from '../inventory/available-quantity.query.js';
import {
  onHandQuantityByItemSubquery,
  itemStockColumns,
  jobIssueDemandSubquery,
} from '../inventory/item-stock.query.js';
import { purchaseRequestSource } from '../inventory-receipts/inventory-receipts.query.js';
import type { CreatePurchaseRequestItemsReq } from './schemas/create-purchase-request-items.req.schema.js';
import type { CreatePurchaseRequestItemReq } from './schemas/create-purchase-request-item.req.schema.js';
import type { CreatePurchaseRequestReq } from './schemas/create-purchase-request.req.schema.js';
import type { GetPurchaseRequestsReq } from './schemas/get-purchase-requests.req.schema.js';
import { PagePurchaseRequestResDto } from './dto/page-purchase-request.res.dto.js';
import { PurchaseRequestResDto } from './dto/purchase-request.res.dto.js';
import {
  archivablePurchaseRequestCondition,
  findBlockingDocuments,
} from './purchase-requests.archive.query.js';
import { PurchaseRequestArchiveState } from './types/purchase-request-archive.type.js';
import type { RejectPurchaseRequestReq } from './schemas/reject-purchase-request.req.schema.js';
import type { UpdatePurchaseRequestItemReq } from './schemas/update-purchase-request-item.req.schema.js';
import type { UpdatePurchaseRequestItemPurchasableReq } from './schemas/update-purchase-request-item-purchasable.req.schema.js';
import type { UpdatePurchaseRequestNeededDateReq } from './schemas/update-purchase-request-needed-date.req.schema.js';
import type { UpdatePurchaseRequestNoteReq } from './schemas/update-purchase-request-note.req.schema.js';
import { CreateShortageRequestInput } from './types/shortage-request.type.js';

/** Đưa `productionOrder.order.buyerPoNo` lên `productionOrder.buyerPoNo` cho ref DTO phẳng. */
function flattenBuyerPoNo(purchaseRequest: {
  productionOrder: { order: { buyerPoNo: string | null } | null } | null;
}) {
  const { productionOrder } = purchaseRequest;

  return {
    ...purchaseRequest,
    productionOrder: productionOrder && {
      ...productionOrder,
      buyerPoNo: productionOrder.order?.buyerPoNo ?? null,
    },
  };
}

@Injectable()
export class PurchaseRequestsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly pdfRendererService: PdfRendererService,
  ) {}

  async getPurchaseRequests(
    query: GetPurchaseRequestsReq,
  ): Promise<OffsetPaginatedDto<PagePurchaseRequestResDto>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const supplyKeyword = query.supplyKeyword
      ? containsPattern(query.supplyKeyword)
      : undefined;

    // `findMany` đặt bí danh cho bảng gốc nên không dùng `exists` tương quan được; mỗi điều kiện
    // dưới đây là một truy vấn con độc lập trả về id của bảng gốc.
    const purchaseRequestIdsWithItem = (pattern: string) =>
      this.db
        .select({ id: purchaseRequestItems.purchaseRequestId })
        .from(purchaseRequestItems)
        .innerJoin(items, eq(items.id, purchaseRequestItems.itemId))
        .where(
          or(
            unaccentILike(items.name, pattern),
            unaccentILike(items.code, pattern),
          ),
        );

    // Ô tìm chung khớp các cột người dùng thấy trên danh sách: mã PR, vật tư, người đề xuất,
    // PO khách (`buyerPoNo`), mã LSX và mã Job.
    const keywordConditionOf = (table: typeof purchaseRequests) =>
      keyword
        ? or(
            unaccentILike(table.code, keyword),
            inArray(table.id, purchaseRequestIdsWithItem(keyword)),
            inArray(
              table.createdBy,
              this.db
                .select({ id: users.id })
                .from(users)
                .where(unaccentILike(users.fullName, keyword)),
            ),
            inArray(
              table.productionOrderId,
              this.db
                .select({ id: productionOrders.id })
                .from(productionOrders)
                .innerJoin(orders, eq(orders.id, productionOrders.orderId))
                .where(
                  or(
                    unaccentILike(productionOrders.code, keyword),
                    unaccentILike(orders.buyerPoNo, keyword),
                  ),
                ),
            ),
            inArray(
              table.productionJobId,
              this.db
                .select({ id: productionJobs.id })
                .from(productionJobs)
                .where(unaccentILike(productionJobs.code, keyword)),
            ),
          )
        : undefined;

    const filtersOf = (table: typeof purchaseRequests) =>
      and(
        keywordConditionOf(table),
        supplyKeyword
          ? inArray(table.id, purchaseRequestIdsWithItem(supplyKeyword))
          : undefined,
        query.productionOrderId
          ? eq(table.productionOrderId, query.productionOrderId)
          : undefined,
        query.productionJobId
          ? eq(table.productionJobId, query.productionJobId)
          : undefined,
        query.requesterId ? eq(table.createdBy, query.requesterId) : undefined,
        query.departmentId
          ? eq(table.departmentId, query.departmentId)
          : undefined,
        query.status ? eq(table.status, query.status) : undefined,
        this.archiveStateConditionOf(table, query.archiveState),
        query.neededDate ? eq(table.neededDate, query.neededDate) : undefined,
        query.createdStartDate
          ? gte(table.createdAt, startOfVnDay(query.createdStartDate))
          : undefined,
        query.createdEndDate
          ? lt(table.createdAt, exclusiveEndOfDay(query.createdEndDate))
          : undefined,
      );

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.purchaseRequests.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: query.limit,
        offset: getOffset(query),
        orderBy: { createdAt: 'desc' },
        with: {
          department: true,
          requesterBy: true,
          senderBy: true,
          approverBy: true,
          rejecterBy: true,
          productionOrder: {
            with: { order: { columns: { buyerPoNo: true } } },
          },
          productionJob: true,
        },
      }),
      this.db
        .select({ total: count() })
        .from(purchaseRequests)
        .where(filtersOf(purchaseRequests)),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(
        PagePurchaseRequestResDto,
        entities.map(flattenBuyerPoNo),
        {
          excludeExtraneousValues: true,
        },
      ),
      new OffsetPaginationDto(total, query),
    );
  }

  async getPurchaseRequest(
    purchaseRequestId: string,
  ): Promise<PurchaseRequestResDto> {
    const purchaseRequest = await this.db.query.purchaseRequests.findFirst({
      where: { id: purchaseRequestId },
      with: {
        department: true,
        requesterBy: true,
        senderBy: true,
        approverBy: true,
        rejecterBy: true,
        archiverBy: true,
        productionOrder: { with: { order: { columns: { buyerPoNo: true } } } },
        productionJob: true,
      },
    });

    if (!purchaseRequest) {
      throw new AppException(ErrorCode.E112, HttpStatus.NOT_FOUND);
    }

    // Chỉ đề xuất đã duyệt mới có thể bị báo giá / đơn đặt hàng giữ dòng.
    const archiveBlockedBy =
      purchaseRequest.status === PurchaseRequestStatus.APPROVED &&
      !purchaseRequest.archivedAt
        ? await findBlockingDocuments(this.db, purchaseRequestId)
        : [];
    const canArchive =
      !purchaseRequest.archivedAt &&
      purchaseRequest.status !== PurchaseRequestStatus.PENDING_APPROVAL &&
      archiveBlockedBy.length === 0;

    const [lines, receipts] = await Promise.all([
      this.getPurchaseRequestLines(purchaseRequestId, {
        productionJobId: purchaseRequest.productionJobId,
        productionOrderId: purchaseRequest.productionOrderId,
      }),
      this.db.query.inventoryReceipts.findMany({
        where: { purchaseRequestId },
        orderBy: { receiptDate: 'desc' },
      }),
    ]);

    return plainToInstance(
      PurchaseRequestResDto,
      {
        ...flattenBuyerPoNo(purchaseRequest),
        canArchive,
        archiveBlockedBy,
        items: lines,
        receipts,
      },
      { excludeExtraneousValues: true },
    );
  }

  /** Dòng đã huỷ (`cancelledAt`) không mua nên không in; hai ô ký là người đề xuất và người duyệt
   * phiếu. */
  async exportPurchaseRequestPdf(
    purchaseRequestId: string,
  ): Promise<StreamableFile> {
    const [purchaseRequest, requestLines] = await Promise.all([
      this.db.query.purchaseRequests.findFirst({
        where: { id: purchaseRequestId },
        with: {
          department: true,
          productionOrder: {
            with: { order: { columns: { buyerPoNo: true } } },
          },
          productionJob: true,
          requesterBy: true,
          approverBy: true,
        },
      }),
      this.db
        .select({
          item: getTableColumns(items),
          unit: getTableColumns(units),
          quantity: purchaseRequestItems.quantity,
          note: purchaseRequestItems.note,
        })
        .from(purchaseRequestItems)
        .innerJoin(items, eq(items.id, purchaseRequestItems.itemId))
        .innerJoin(units, eq(units.id, items.unitId))
        .where(
          and(
            eq(purchaseRequestItems.purchaseRequestId, purchaseRequestId),
            isNull(purchaseRequestItems.cancelledAt),
          ),
        )
        .orderBy(asc(items.code)),
    ]);

    if (!purchaseRequest) {
      throw new AppException(ErrorCode.E112, HttpStatus.NOT_FOUND);
    }

    // Có cả PO khách lẫn ghi chú thì in "PO (lý do)", ngược lại lấy cái có.
    const buyerPoNo = purchaseRequest.productionOrder?.order?.buyerPoNo;
    const source =
      buyerPoNo && purchaseRequest.note
        ? `${buyerPoNo} (${purchaseRequest.note})`
        : (purchaseRequestSource(purchaseRequest) ?? '');

    const context = {
      code: purchaseRequest.code,
      request_date: format(purchaseRequest.createdAt, 'dd/MM/yyyy', {
        in: vnZone,
      }),
      needed_date: format(purchaseRequest.neededDate, 'dd/MM/yyyy', {
        in: vnZone,
      }),
      source,
      job_code: purchaseRequest.productionJob?.code ?? '',
      department_name: purchaseRequest.department?.name ?? '',
      creator_name: purchaseRequest.requesterBy?.fullName ?? '',
      creator_date: format(purchaseRequest.createdAt, 'dd/MM/yyyy', {
        in: vnZone,
      }),
      approver_name: purchaseRequest.approverBy?.fullName ?? '',
      approver_date: purchaseRequest.approvedAt
        ? format(purchaseRequest.approvedAt, 'dd/MM/yyyy', { in: vnZone })
        : '',
      request_items: requestLines.map((line, index) => ({
        stt: index + 1,
        item_code: line.item.code,
        item_name: line.item.name,
        unit_name: line.unit.name,
        quantity: formatDecimal(line.quantity),
        note: line.note ?? '',
      })),
    };

    const buffer = await this.pdfRendererService.render(
      FormTemplateType.PURCHASE_REQUEST,
      context,
    );

    const fileName = buildFormPdfFileName(
      FormTemplateType.PURCHASE_REQUEST,
      purchaseRequest.code,
    );
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  /** `purchase_request_items` không có `sortOrder`, và relational query API không order được
   * theo cột của bảng join (`items.code`) — dùng `.select()` + join để Postgres sort thay vì
   * `.sort()` trong JS. `onHand`/`bomDemand` dùng chung với `InventoryReceiptsService` —
   * xem `item-stock.query.ts`; `available` từ `availableQuantityByItemSubquery`. */
  private async getPurchaseRequestLines(
    purchaseRequestId: string,
    scope: {
      productionJobId: string | null;
      productionOrderId: string | null;
    },
  ) {
    const balance = onHandQuantityByItemSubquery(this.db);
    const demand = jobIssueDemandSubquery(this.db, scope);
    // Số "khả dụng" của hệ thống (cùng màn Tồn kho vật tư): join subquery chung vào câu select bên dưới,
    // không phải `onHand − bomDemand` của riêng Job này (cột đó chỉ là nhu cầu của Job).
    const available = availableQuantityByItemSubquery(this.db);

    const rows = await this.db
      .select({
        id: purchaseRequestItems.id,
        quantity: purchaseRequestItems.quantity,
        note: purchaseRequestItems.note,
        cancelledAt: purchaseRequestItems.cancelledAt,
        ...itemStockColumns(balance, demand),
        fromStock: purchaseRequestItems.fromStockQty,
        available: available.availableQuantity,
        item: getTableColumns(items),
        unit: getTableColumns(units),
        imageFile: getTableColumns(files),
      })
      .from(purchaseRequestItems)
      .innerJoin(items, eq(items.id, purchaseRequestItems.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .leftJoin(files, eq(files.id, items.imageFileId))
      .leftJoin(balance, eq(balance.itemId, items.id))
      .leftJoin(demand, eq(demand.itemId, items.id))
      .innerJoin(available, eq(available.itemId, items.id))
      .where(eq(purchaseRequestItems.purchaseRequestId, purchaseRequestId))
      .orderBy(asc(items.code));

    // `unit`/`imageFile` join phẳng ở cấp gốc — lồng vào trong `item` cho khớp shape
    // `OrderItemRefResDto` (`item.unit`, `item.image`) mà `.select()` không tự lồng được.
    // `imageFile` bắt buộc ở cấp gốc: drizzle chỉ null-collapse LEFT JOIN trượt ở độ sâu 1
    // (`mapResultRow`), lồng sẵn trong `item` sẽ ra `{id: null, ...}` chứ không phải `null`.
    return rows.map(({ item, unit, imageFile, ...line }) => ({
      ...line,
      item: { ...item, unit, imageFile },
    }));
  }

  /** Chỉ vật tư `SUPPLY`, không trùng nhau và không trùng dòng đã có (`E287`) — muốn đổi SL thì sửa
   * dòng hiện có. Cùng cửa `DRAFT`/`REJECTED` với sửa/xoá dòng. */
  async createPurchaseRequestItems(
    purchaseRequestId: string,
    body: CreatePurchaseRequestItemsReq,
  ): Promise<void> {
    await this.ensureRequestItemsValid(body.items);

    await this.db.transaction(async (tx) => {
      await this.ensurePurchaseRequestEditable(tx, purchaseRequestId);

      const existing = await tx.query.purchaseRequestItems.findMany({
        columns: { itemId: true },
        where: {
          purchaseRequestId,
          itemId: { in: body.items.map((item) => item.itemId) },
        },
      });

      if (existing.length) {
        throw new AppException(ErrorCode.E287, HttpStatus.CONFLICT);
      }

      await tx.insert(purchaseRequestItems).values(
        body.items.map((item) => ({
          ...item,
          purchaseRequestId,
        })),
      );
    });
  }

  async updatePurchaseRequestItem(
    purchaseRequestId: string,
    purchaseRequestItemId: string,
    body: UpdatePurchaseRequestItemReq,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.ensurePurchaseRequestEditable(tx, purchaseRequestId);

      const item = await tx.query.purchaseRequestItems.findFirst({
        columns: { id: true },
        where: { id: purchaseRequestItemId, purchaseRequestId },
      });

      if (!item) {
        throw new AppException(ErrorCode.E113, HttpStatus.NOT_FOUND);
      }

      if (hasFields(body)) {
        await tx
          .update(purchaseRequestItems)
          .set(body)
          .where(eq(purchaseRequestItems.id, purchaseRequestItemId));
      }
    });
  }

  /** Phải còn ≥ 1 dòng sau khi xoá (`E115`): phiếu 0 dòng vẫn `send`/`approve` được vì không route
   * nào đếm dòng. Bỏ hẳn phiếu thì dùng `deletePurchaseRequest`. */
  async deletePurchaseRequestItem(
    purchaseRequestId: string,
    purchaseRequestItemId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.ensurePurchaseRequestEditable(tx, purchaseRequestId);

      const item = await tx.query.purchaseRequestItems.findFirst({
        columns: { id: true },
        where: { id: purchaseRequestItemId, purchaseRequestId },
      });

      if (!item) {
        throw new AppException(ErrorCode.E113, HttpStatus.NOT_FOUND);
      }

      const [{ total }] = await tx
        .select({ total: count() })
        .from(purchaseRequestItems)
        .where(eq(purchaseRequestItems.purchaseRequestId, purchaseRequestId));

      if (total <= 1) {
        throw new AppException(ErrorCode.E115, HttpStatus.CONFLICT);
      }

      await tx
        .delete(purchaseRequestItems)
        .where(eq(purchaseRequestItems.id, purchaseRequestItemId));
    });
  }
  /** Mua/không mua một dòng — chỉ sau khi đề xuất `APPROVED`. Không mua bị chặn khi dòng còn trong
   * PO đang mở (`E125`; PO đã đóng sớm hoặc đã huỷ thì không tính) hoặc trong RFQ nháp/chờ duyệt
   * (`E299`, nếu không duyệt RFQ vẫn sinh PO cho dòng này). Đã không mua thì giữ nguyên người và
   * thời điểm gốc. */
  async updatePurchaseRequestItemPurchasable(
    purchaseRequestId: string,
    purchaseRequestItemId: string,
    body: UpdatePurchaseRequestItemPurchasableReq,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [pr] = await tx
        .select({
          status: purchaseRequests.status,
          archivedAt: purchaseRequests.archivedAt,
        })
        .from(purchaseRequests)
        .where(eq(purchaseRequests.id, purchaseRequestId))
        .limit(1)
        // Khoá chung để chờ lưu trữ đang chạy (`for update`): không bỏ "Không mua" của dòng
        // trên đề xuất vừa được lưu trữ.
        .for('share');

      if (!pr) {
        throw new AppException(ErrorCode.E112, HttpStatus.NOT_FOUND);
      }
      this.ensureNotArchived(pr);

      if (pr.status !== PurchaseRequestStatus.APPROVED) {
        throw new AppException(ErrorCode.E298, HttpStatus.CONFLICT);
      }

      const [item] = await tx
        .select({ cancelledAt: purchaseRequestItems.cancelledAt })
        .from(purchaseRequestItems)
        .where(
          and(
            eq(purchaseRequestItems.id, purchaseRequestItemId),
            eq(purchaseRequestItems.purchaseRequestId, purchaseRequestId),
          ),
        )
        .limit(1)
        .for('update');

      if (!item) {
        throw new AppException(ErrorCode.E113, HttpStatus.NOT_FOUND);
      }

      if (body.requiresPurchase) {
        await tx
          .update(purchaseRequestItems)
          .set({
            cancelledAt: null,
            cancelledBy: null,
            cancellationReason: null,
          })
          .where(eq(purchaseRequestItems.id, purchaseRequestItemId));
        return;
      }

      if (item.cancelledAt) {
        return;
      }

      const [openOrderLine] = await tx
        .select({ id: purchaseOrderItems.id })
        .from(purchaseOrderItems)
        .innerJoin(
          purchaseOrders,
          eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId),
        )
        .where(
          and(
            eq(purchaseOrderItems.purchaseRequestItemId, purchaseRequestItemId),
            ne(purchaseOrders.status, PurchaseOrderStatus.CANCELLED),
            isNull(purchaseOrders.closedAt),
          ),
        )
        .limit(1);

      if (openOrderLine) {
        throw new AppException(ErrorCode.E125, HttpStatus.CONFLICT);
      }

      const [pendingQuotationLine] = await tx
        .select({ id: purchaseQuotationItemAllocations.id })
        .from(purchaseQuotationItemAllocations)
        .innerJoin(
          purchaseQuotationItems,
          eq(
            purchaseQuotationItems.id,
            purchaseQuotationItemAllocations.quotationItemId,
          ),
        )
        .innerJoin(
          purchaseQuotations,
          eq(purchaseQuotations.id, purchaseQuotationItems.quotationId),
        )
        .where(
          and(
            eq(
              purchaseQuotationItemAllocations.purchaseRequestItemId,
              purchaseRequestItemId,
            ),
            inArray(purchaseQuotations.status, [
              PurchaseQuotationStatus.DRAFT,
              PurchaseQuotationStatus.PENDING_APPROVAL,
            ]),
          ),
        )
        .limit(1);

      if (pendingQuotationLine) {
        throw new AppException(ErrorCode.E299, HttpStatus.CONFLICT);
      }

      await tx
        .update(purchaseRequestItems)
        .set({
          cancelledAt: new Date(),
          cancelledBy: userId,
        })
        .where(eq(purchaseRequestItems.id, purchaseRequestItemId));
    });
  }

  /** Một `delete` chạm 3 bảng: dòng vật tư theo `ON DELETE CASCADE`, phiếu nhập kho chỉ bị bỏ
   * trống `purchaseRequestId` (`set null`) — mất trace, có chủ ý. Xem
   * `docs/CODEMAPS/purchasing.md`. */
  async deletePurchaseRequest(purchaseRequestId: string): Promise<void> {
    await this.ensurePurchaseRequestDeletable(purchaseRequestId);

    await this.db
      .delete(purchaseRequests)
      .where(eq(purchaseRequests.id, purchaseRequestId));
  }

  async updatePurchaseRequestNote(
    purchaseRequestId: string,
    body: UpdatePurchaseRequestNoteReq,
  ): Promise<void> {
    const purchaseRequest = await this.db.query.purchaseRequests.findFirst({
      columns: { id: true, archivedAt: true },
      where: { id: purchaseRequestId },
    });
    if (!purchaseRequest) {
      throw new AppException(ErrorCode.E112, HttpStatus.NOT_FOUND);
    }
    this.ensureNotArchived(purchaseRequest);

    await this.db
      .update(purchaseRequests)
      .set({ note: body.note })
      .where(eq(purchaseRequests.id, purchaseRequestId));
  }

  /** Cùng cửa `DRAFT`/`REJECTED` với sửa dòng vật tư (`ensurePurchaseRequestEditable`, `REJECTED` tự
   * về `DRAFT`). Cần vì đề xuất tự sinh khi `startJob` luôn có ngày cần = ngày tạo
   * (`createShortageRequest`) và người dùng không có cách nào đặt lại. */
  async updatePurchaseRequestNeededDate(
    purchaseRequestId: string,
    body: UpdatePurchaseRequestNeededDateReq,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.ensurePurchaseRequestEditable(tx, purchaseRequestId);

      await tx
        .update(purchaseRequests)
        .set({ neededDate: body.neededDate })
        .where(eq(purchaseRequests.id, purchaseRequestId));
    });
  }

  async sendPurchaseRequest(
    purchaseRequestId: string,
    userId: string,
  ): Promise<void> {
    await this.ensurePurchaseRequestSendable(purchaseRequestId);

    // Điều kiện trạng thái nằm ngay trong UPDATE để hai thao tác đồng thời không ghi đè nhau.
    const [sentPurchaseRequest] = await this.db
      .update(purchaseRequests)
      .set({
        status: PurchaseRequestStatus.PENDING_APPROVAL,
        sentBy: userId,
        sentAt: new Date(),
      })
      .where(
        and(
          eq(purchaseRequests.id, purchaseRequestId),
          isNull(purchaseRequests.archivedAt),
          inArray(purchaseRequests.status, [
            PurchaseRequestStatus.DRAFT,
            PurchaseRequestStatus.REJECTED,
          ]),
        ),
      )
      .returning({ id: purchaseRequests.id });

    if (!sentPurchaseRequest) {
      throw new AppException(ErrorCode.E114, HttpStatus.CONFLICT);
    }
  }

  async approvePurchaseRequest(
    purchaseRequestId: string,
    userId: string,
  ): Promise<void> {
    await this.ensurePendingApproval(purchaseRequestId);

    const [approvedPurchaseRequest] = await this.db
      .update(purchaseRequests)
      .set({
        status: PurchaseRequestStatus.APPROVED,
        approvedBy: userId,
        approvedAt: new Date(),
      })
      .where(
        and(
          eq(purchaseRequests.id, purchaseRequestId),
          eq(purchaseRequests.status, PurchaseRequestStatus.PENDING_APPROVAL),
        ),
      )
      .returning({ id: purchaseRequests.id });

    if (!approvedPurchaseRequest) {
      throw new AppException(ErrorCode.E116, HttpStatus.CONFLICT);
    }
  }

  /** `REJECTED` gửi duyệt lại thẳng (`sendPurchaseRequest`), hoặc sửa/xoá dòng vật tư
   * (`ensurePurchaseRequestEditable`) để tự về `DRAFT`, hoặc xoá phiếu. */
  async rejectPurchaseRequest(
    purchaseRequestId: string,
    body: RejectPurchaseRequestReq,
    userId: string,
  ): Promise<void> {
    await this.ensurePendingApproval(purchaseRequestId);

    const [rejectedPurchaseRequest] = await this.db
      .update(purchaseRequests)
      .set({
        status: PurchaseRequestStatus.REJECTED,
        rejectedBy: userId,
        rejectedAt: new Date(),
        rejectionReason: body.reason,
      })
      .where(
        and(
          eq(purchaseRequests.id, purchaseRequestId),
          eq(purchaseRequests.status, PurchaseRequestStatus.PENDING_APPROVAL),
        ),
      )
      .returning({ id: purchaseRequests.id });

    if (!rejectedPurchaseRequest) {
      throw new AppException(ErrorCode.E116, HttpStatus.CONFLICT);
    }
  }

  /** Phiếu đã lưu trữ chỉ đọc: muốn sửa, gửi duyệt hay xoá thì phải bỏ lưu trữ trước (`E360`). */
  private ensureNotArchived(purchaseRequest: { archivedAt: Date | null }) {
    if (purchaseRequest.archivedAt) {
      throw new AppException(ErrorCode.E360, HttpStatus.CONFLICT);
    }
  }

  /** Mặc định `ACTIVE` để danh sách không lẫn phiếu đã lưu trữ. */
  private archiveStateConditionOf(
    table: typeof purchaseRequests,
    archiveState = PurchaseRequestArchiveState.ACTIVE,
  ) {
    switch (archiveState) {
      case PurchaseRequestArchiveState.ARCHIVED:
        return isNotNull(table.archivedAt);
      case PurchaseRequestArchiveState.ARCHIVABLE:
        return archivablePurchaseRequestCondition(this.db, table);
      default:
        return isNull(table.archivedAt);
    }
  }

  /** Chỉ dùng cho `sendPurchaseRequest` — `DRAFT` hoặc `REJECTED` (gửi duyệt lại), không đổi trạng
   * trước khi gửi như `ensurePurchaseRequestEditable`. */
  private async ensurePurchaseRequestSendable(purchaseRequestId: string) {
    const purchaseRequest = await this.db.query.purchaseRequests.findFirst({
      columns: { id: true, status: true, archivedAt: true },
      where: { id: purchaseRequestId },
    });

    if (!purchaseRequest) {
      throw new AppException(ErrorCode.E112, HttpStatus.NOT_FOUND);
    }
    this.ensureNotArchived(purchaseRequest);

    if (
      purchaseRequest.status !== PurchaseRequestStatus.DRAFT &&
      purchaseRequest.status !== PurchaseRequestStatus.REJECTED
    ) {
      throw new AppException(ErrorCode.E114, HttpStatus.CONFLICT);
    }

    return purchaseRequest;
  }

  /** Sửa/xoá dòng hợp lệ khi `DRAFT` hoặc `REJECTED` — `PENDING_APPROVAL`/`APPROVED` khoá cứng
   * (`E114`). Đang `REJECTED` thì tự đưa về `DRAFT` ngay trong transaction của nơi gọi (coi như
   * sửa lại từ đầu), giữ nguyên lịch sử `rejectedBy`/`rejectedAt`/`rejectionReason`. */
  private async ensurePurchaseRequestEditable(
    tx: DbTransaction,
    purchaseRequestId: string,
  ) {
    const purchaseRequest = await tx.query.purchaseRequests.findFirst({
      columns: { id: true, status: true, archivedAt: true },
      where: { id: purchaseRequestId },
    });

    if (!purchaseRequest) {
      throw new AppException(ErrorCode.E112, HttpStatus.NOT_FOUND);
    }
    this.ensureNotArchived(purchaseRequest);

    if (
      purchaseRequest.status === PurchaseRequestStatus.PENDING_APPROVAL ||
      purchaseRequest.status === PurchaseRequestStatus.APPROVED
    ) {
      throw new AppException(ErrorCode.E114, HttpStatus.CONFLICT);
    }

    if (purchaseRequest.status === PurchaseRequestStatus.REJECTED) {
      await tx
        .update(purchaseRequests)
        .set({ status: PurchaseRequestStatus.DRAFT })
        .where(eq(purchaseRequests.id, purchaseRequestId));
    }

    return purchaseRequest;
  }

  /** Sibling read-only của `ensurePurchaseRequestEditable`: cùng cửa `DRAFT`/`REJECTED` nhưng cố
   * ý không mở `REJECTED → DRAFT` vì phiếu bị xoá ngay sau đó. Read-only nên
   * `deletePurchaseRequest` không cần transaction. */
  private async ensurePurchaseRequestDeletable(purchaseRequestId: string) {
    const purchaseRequest = await this.db.query.purchaseRequests.findFirst({
      columns: { id: true, status: true, archivedAt: true },
      where: { id: purchaseRequestId },
    });

    if (!purchaseRequest) {
      throw new AppException(ErrorCode.E112, HttpStatus.NOT_FOUND);
    }
    this.ensureNotArchived(purchaseRequest);

    if (
      purchaseRequest.status !== PurchaseRequestStatus.DRAFT &&
      purchaseRequest.status !== PurchaseRequestStatus.REJECTED
    ) {
      throw new AppException(ErrorCode.E114, HttpStatus.CONFLICT);
    }

    return purchaseRequest;
  }

  /** `approve`/`reject` chỉ hợp lệ từ `PENDING_APPROVAL` — sibling của `ensurePurchaseRequestSendable`. */
  private async ensurePendingApproval(purchaseRequestId: string) {
    const purchaseRequest = await this.db.query.purchaseRequests.findFirst({
      columns: { id: true, status: true },
      where: { id: purchaseRequestId },
    });

    if (!purchaseRequest) {
      throw new AppException(ErrorCode.E112, HttpStatus.NOT_FOUND);
    }

    if (purchaseRequest.status !== PurchaseRequestStatus.PENDING_APPROVAL) {
      throw new AppException(ErrorCode.E116, HttpStatus.CONFLICT);
    }

    return purchaseRequest;
  }

  /** Đường sinh **tay** — luôn `DRAFT`, luôn là đề xuất chung (`productionOrderId`/
   * `productionJobId` để `NULL`); muốn gắn LSX/Job thì chỉ có `createShortageRequest`. */
  async createPurchaseRequest(
    body: CreatePurchaseRequestReq,
    userId: string,
  ): Promise<void> {
    const { items: itemsToCreate, ...purchaseRequestFields } = body;

    await Promise.all([
      this.ensureDepartmentExists(purchaseRequestFields.departmentId),
      this.ensureRequestItemsValid(itemsToCreate),
    ]);

    await this.db.transaction(async (tx) => {
      const code = await generateDocumentCode(
        tx,
        DocumentType.PURCHASE_REQUEST,
      );

      const [purchaseRequest] = await tx
        .insert(purchaseRequests)
        .values({ ...purchaseRequestFields, code, createdBy: userId })
        .returning({ id: purchaseRequests.id });

      await tx.insert(purchaseRequestItems).values(
        itemsToCreate.map((item) => ({
          ...item,
          purchaseRequestId: purchaseRequest.id,
        })),
      );
    });
  }

  private async ensureDepartmentExists(departmentId: string): Promise<void> {
    const department = await this.db.query.departments.findFirst({
      columns: { id: true },
      where: { id: departmentId },
    });

    if (!department) {
      throw new AppException(ErrorCode.E014, HttpStatus.NOT_FOUND);
    }
  }

  /** Ngoài "tồn tại" còn chốt ba bất biến chỉ đường tay mới phá được: không rỗng (`E146`), không
   * trùng `itemId` trong cùng payload (`E147`) và mọi dòng phải là SUPPLY (`E148`) — đường tự động lấy
   * dòng từ `production_job_issues` nên vốn đã đúng cả ba. */
  private async ensureRequestItemsValid(
    itemsToValidate: CreatePurchaseRequestItemReq[],
  ): Promise<void> {
    if (!itemsToValidate.length) {
      throw new AppException(ErrorCode.E146, HttpStatus.BAD_REQUEST);
    }

    const itemIds = itemsToValidate.map((item) => item.itemId);

    if (new Set(itemIds).size !== itemIds.length) {
      throw new AppException(ErrorCode.E147, HttpStatus.CONFLICT);
    }

    const found = await this.db.query.items.findMany({
      columns: { id: true, type: true },
      where: { id: { in: itemIds }, deletedAt: { isNull: true } },
    });

    if (found.length !== itemIds.length) {
      throw new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND);
    }

    if (found.some((item) => item.type !== ItemType.SUPPLY)) {
      throw new AppException(ErrorCode.E148, HttpStatus.BAD_REQUEST);
    }
  }

  /** Đường sinh **tự động** duy nhất — gọi từ `ProductionJobsService.startJob` khi Job thiếu vật
   * tư, ghi header + dòng trong transaction của nơi gọi. Khác `createPurchaseRequest` (đường tay)
   * ở chỗ luôn gắn `productionOrderId`/`productionJobId` và `quantity` là phần thiếu đã chốt.
   * `note` để trống vì số PO đọc từ đơn qua LSX, chỉ có giá trị khi người dùng tự sửa cột
   * "PO / Lý do". Bỏ chép số PO vào `note` từ 03/11/2026: bản chép lệch khi đơn đổi PO sau duyệt. */
  async createShortageRequest(
    tx: DbTransaction,
    input: CreateShortageRequestInput,
  ): Promise<void> {
    const { items, ...purchaseRequestFields } = input;
    const code = await generateDocumentCode(tx, DocumentType.PURCHASE_REQUEST);

    const [purchaseRequest] = await tx
      .insert(purchaseRequests)
      .values({
        ...purchaseRequestFields,
        code,
        neededDate: vnToday(),
      })
      .returning({ id: purchaseRequests.id });

    await tx.insert(purchaseRequestItems).values(
      items.map((item) => ({
        ...item,
        purchaseRequestId: purchaseRequest.id,
      })),
    );
  }
}
