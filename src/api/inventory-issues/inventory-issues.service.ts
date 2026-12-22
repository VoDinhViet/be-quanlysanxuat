import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { format } from 'date-fns';
import { and, count, desc, eq, gte, inArray, lt, ne, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import {
  buildXlsxBuffer,
  ensureExportWithinLimit,
  EXPORT_ROW_LIMIT,
  XLSX_MIME,
} from '../../common/utils/excel.js';
import { hasFields } from '../../common/utils/object.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { getFileTimestamp, vnZone } from '../../common/utils/time.js';
import { formatDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  businessPartners,
  departments,
  InventoryDocumentStatus,
  InventoryIssueType,
  inventoryIssueFiles,
  inventoryIssueItems,
  inventoryIssues,
  InventoryReferenceType,
  inventoryRequisitions,
  InventoryRequisitionStatus,
  InventoryRequisitionType,
  InventoryTransactionType,
  items,
  ItemType,
  orders,
  outboundOrders,
  OutboundOrderStatus,
  productionJobs,
  productionOrders,
  users,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  FormTemplateType,
  buildFormPdfFileName,
} from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { hasPendingIqcForItems } from '../iqc/iqc.query.js';
import { FilesService } from '../files/files.service.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import {
  INVENTORY_ISSUE_EXPORT_COLUMNS,
  InventoryIssueExport,
} from './inventory-issues.export.js';
import { closeOrdersIfFullyDelivered } from '../outbound-orders/outbound-orders.query.js';
import type { CreateInventoryIssueReq } from './schemas/create-inventory-issue.req.schema.js';
import type { ExportInventoryIssuesReq } from './schemas/export-inventory-issues.req.schema.js';
import type { GetInventoryIssuesReq } from './schemas/get-inventory-issues.req.schema.js';
import type { InventoryIssueItemReq } from './schemas/inventory-issue-item.req.schema.js';
import type { PostInventoryIssueReq } from './schemas/post-inventory-issue.req.schema.js';
import type { UpdateInventoryIssueReq } from './schemas/update-inventory-issue.req.schema.js';
import { z } from 'zod';
import {
  inventoryIssueResSchema,
  type InventoryIssueRes,
} from './schemas/inventory-issue.res.schema.js';
import {
  pageInventoryIssueResSchema,
  type PageInventoryIssueRes,
} from './schemas/page-inventory-issue.res.schema.js';

/** Loại phiếu → loại bút toán lúc `post` — bảng đầy đủ ở `docs/CODEMAPS/inventory.md`. */
const issueTypeTransactionType: Record<
  InventoryIssueType,
  InventoryTransactionType
> = {
  [InventoryIssueType.SALES]: InventoryTransactionType.ISSUE,
  [InventoryIssueType.RETURN]: InventoryTransactionType.ISSUE,
  [InventoryIssueType.PRODUCTION]: InventoryTransactionType.PRODUCTION_OUT,
};

type RequisitionOfIssue = {
  id: string;
  code: string;
  type: InventoryRequisitionType;
  reason: string | null;
};

/** Cột "PO / Lý do" của danh sách phiếu xuất, theo phiếu lãnh sinh ra phiếu: lãnh từ LSX → số PO của
 * đơn hàng; lãnh khác → lý do lãnh. Phiếu không có phiếu lãnh (tạo tay) → ghi chú phiếu. */
function resolvePoOrReason(
  requisition: RequisitionOfIssue | null,
  buyerPoNo: string | null,
  note: string | null,
): string | null {
  if (!requisition) return note;

  return requisition.type === InventoryRequisitionType.PRODUCTION
    ? buyerPoNo
    : requisition.reason;
}

@Injectable()
export class InventoryIssuesService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly inventoryPostingService: InventoryPostingService,
    private readonly filesService: FilesService,
    private readonly pdfRendererService: PdfRendererService,
  ) {}

  async getInventoryIssues(
    query: GetInventoryIssuesReq,
  ): Promise<OffsetPaginatedDto<PageInventoryIssueRes>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const filtersOf = (table: typeof inventoryIssues) =>
      and(
        // Tìm theo mã phiếu, lý do/PO (note), mã LSX/Job hoặc mã/tên vật tư trong dòng phiếu. Dùng
        // `inArray` + subquery độc lập: relational query đặt alias cho bảng chính nên `exists` tương
        // quan sẽ vỡ SQL.
        keyword
          ? or(
              unaccentILike(table.code, keyword),
              unaccentILike(table.note, keyword),
              inArray(
                table.productionOrderId,
                this.db
                  .select({ id: productionOrders.id })
                  .from(productionOrders)
                  .where(unaccentILike(productionOrders.code, keyword)),
              ),
              inArray(
                table.productionJobId,
                this.db
                  .select({ id: productionJobs.id })
                  .from(productionJobs)
                  .where(unaccentILike(productionJobs.code, keyword)),
              ),
              inArray(
                table.id,
                this.db
                  .select({ issueId: inventoryIssueItems.issueId })
                  .from(inventoryIssueItems)
                  .innerJoin(items, eq(items.id, inventoryIssueItems.itemId))
                  .where(
                    or(
                      unaccentILike(items.code, keyword),
                      unaccentILike(items.name, keyword),
                    ),
                  ),
              ),
            )
          : undefined,
        query.issueType ? eq(table.issueType, query.issueType) : undefined,
        query.excludeIssueType
          ? ne(table.issueType, query.excludeIssueType)
          : undefined,
        query.status ? eq(table.status, query.status) : undefined,
        query.productionOrderId
          ? eq(table.productionOrderId, query.productionOrderId)
          : undefined,
        query.productionJobId
          ? eq(table.productionJobId, query.productionJobId)
          : undefined,
        query.departmentId
          ? eq(table.departmentId, query.departmentId)
          : undefined,
        query.startDate ? gte(table.issueDate, query.startDate) : undefined,
        // Exclusive next-day boundary — `endDate` parses to midnight UTC, `lte` would drop same-day rows.
        query.endDate
          ? lt(
              table.issueDate,
              new Date(query.endDate.getTime() + 24 * 60 * 60 * 1000),
            )
          : undefined,
      );

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.inventoryIssues.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: query.limit,
        offset: getOffset(query),
        orderBy: { issueDate: 'desc', createdAt: 'desc' },
        with: {
          productionOrder: {
            with: { order: { columns: { buyerPoNo: true } } },
          },
          productionJob: true,
          outboundOrder: {
            columns: { id: true, code: true },
            with: {
              partner: { columns: { id: true, code: true, name: true } },
            },
          },
          department: true,
          requesterBy: true,
          posterBy: true,
          creatorBy: true,
          items: { with: { item: true, unit: true } },
        },
      }),
      this.db
        .select({ total: count() })
        .from(inventoryIssues)
        .where(filtersOf(inventoryIssues)),
    ]);

    const requisitionByIssueId = await this.getRequisitionsByIssueIds(
      entities.map((entity) => entity.id),
    );

    return new OffsetPaginatedDto(
      z.array(pageInventoryIssueResSchema).parse(
        entities.map((entity) => {
          const requisition = requisitionByIssueId.get(entity.id) ?? null;

          return {
            ...entity,
            requisition,
            poOrReason: resolvePoOrReason(
              requisition,
              entity.productionOrder?.order.buyerPoNo ?? null,
              entity.note,
            ),
          };
        }),
      ),
      new OffsetPaginationDto(total, query),
    );
  }

  async exportInventoryIssues(
    query: ExportInventoryIssuesReq,
  ): Promise<StreamableFile> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const where = and(
      keyword
        ? or(
            unaccentILike(inventoryIssues.code, keyword),
            unaccentILike(inventoryIssues.note, keyword),
            inArray(
              inventoryIssues.productionOrderId,
              this.db
                .select({ id: productionOrders.id })
                .from(productionOrders)
                .where(unaccentILike(productionOrders.code, keyword)),
            ),
            inArray(
              inventoryIssues.productionJobId,
              this.db
                .select({ id: productionJobs.id })
                .from(productionJobs)
                .where(unaccentILike(productionJobs.code, keyword)),
            ),
            inArray(
              inventoryIssues.id,
              this.db
                .select({ issueId: inventoryIssueItems.issueId })
                .from(inventoryIssueItems)
                .innerJoin(items, eq(items.id, inventoryIssueItems.itemId))
                .where(
                  or(
                    unaccentILike(items.code, keyword),
                    unaccentILike(items.name, keyword),
                  ),
                ),
            ),
          )
        : undefined,
      query.issueType
        ? eq(inventoryIssues.issueType, query.issueType)
        : undefined,
      query.excludeIssueType
        ? ne(inventoryIssues.issueType, query.excludeIssueType)
        : undefined,
      query.status ? eq(inventoryIssues.status, query.status) : undefined,
      query.productionOrderId
        ? eq(inventoryIssues.productionOrderId, query.productionOrderId)
        : undefined,
      query.productionJobId
        ? eq(inventoryIssues.productionJobId, query.productionJobId)
        : undefined,
      query.departmentId
        ? eq(inventoryIssues.departmentId, query.departmentId)
        : undefined,
      query.startDate
        ? gte(inventoryIssues.issueDate, query.startDate)
        : undefined,
      // Cùng cận ngày kế tiếp (loại trừ) như danh sách: `endDate` là 0h UTC nên `lte` mất phiếu cùng ngày.
      query.endDate
        ? lt(
            inventoryIssues.issueDate,
            new Date(query.endDate.getTime() + 24 * 60 * 60 * 1000),
          )
        : undefined,
    );

    const listedIssues = await this.db
      .select({
        id: inventoryIssues.id,
        code: inventoryIssues.code,
        note: inventoryIssues.note,
        outboundOrderCode: outboundOrders.code,
        partnerName: businessPartners.name,
        issueDate: inventoryIssues.issueDate,
        issueType: inventoryIssues.issueType,
        departmentName: departments.name,
        productionJobCode: productionJobs.code,
        productionOrderCode: productionOrders.code,
        buyerPoNo: orders.buyerPoNo,
        status: inventoryIssues.status,
        creatorName: users.fullName,
      })
      .from(inventoryIssues)
      .leftJoin(
        outboundOrders,
        eq(outboundOrders.id, inventoryIssues.outboundOrderId),
      )
      .leftJoin(
        businessPartners,
        eq(businessPartners.id, outboundOrders.partnerId),
      )
      .leftJoin(departments, eq(departments.id, inventoryIssues.departmentId))
      .leftJoin(
        productionJobs,
        eq(productionJobs.id, inventoryIssues.productionJobId),
      )
      .leftJoin(
        productionOrders,
        eq(productionOrders.id, inventoryIssues.productionOrderId),
      )
      .leftJoin(orders, eq(orders.id, productionOrders.orderId))
      .leftJoin(users, eq(users.id, inventoryIssues.createdBy))
      .where(where)
      .orderBy(desc(inventoryIssues.issueDate), desc(inventoryIssues.createdAt))
      .limit(EXPORT_ROW_LIMIT + 1);
    ensureExportWithinLimit(listedIssues.length);

    const requisitionByIssueId = await this.getRequisitionsByIssueIds(
      listedIssues.map((issue) => issue.id),
    );
    const inventoryIssueExports: InventoryIssueExport[] = listedIssues.map(
      (issue) => {
        const requisition = requisitionByIssueId.get(issue.id) ?? null;

        return {
          ...issue,
          requisitionCode: requisition?.code ?? null,
          poOrReason: resolvePoOrReason(
            requisition,
            issue.buyerPoNo,
            issue.note,
          ),
        };
      },
    );
    const buffer = await buildXlsxBuffer(
      'Phiếu xuất kho',
      INVENTORY_ISSUE_EXPORT_COLUMNS,
      inventoryIssueExports,
    );

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="inventory-issues-${getFileTimestamp()}.xlsx"`,
    });
  }

  private async getRequisitionsByIssueIds(
    issueIds: string[],
  ): Promise<Map<string, RequisitionOfIssue>> {
    if (!issueIds.length) return new Map();

    const requisitions = await this.db
      .select({
        id: inventoryRequisitions.id,
        code: inventoryRequisitions.code,
        type: inventoryRequisitions.type,
        reason: inventoryRequisitions.reason,
        issueId: inventoryRequisitions.inventoryIssueId,
      })
      .from(inventoryRequisitions)
      .where(inArray(inventoryRequisitions.inventoryIssueId, issueIds));

    return new Map(
      requisitions.flatMap((requisition) =>
        requisition.issueId ? [[requisition.issueId, requisition]] : [],
      ),
    );
  }

  async getInventoryIssue(issueId: string): Promise<InventoryIssueRes> {
    const inventoryIssue = await this.db.query.inventoryIssues.findFirst({
      where: { id: issueId },
      with: {
        productionOrder: true,
        productionJob: true,
        outboundOrder: {
          columns: { id: true, code: true },
          with: { partner: { columns: { id: true, code: true, name: true } } },
        },
        department: true,
        requesterBy: true,
        posterBy: true,
        creatorBy: true,
        items: { with: { item: true, unit: true } },
        files: {
          with: { file: true },
          orderBy: { createdAt: 'asc', id: 'asc' },
        },
      },
    });

    if (!inventoryIssue) {
      throw new AppException(ErrorCode.E096, HttpStatus.NOT_FOUND);
    }

    const requisitionByIssueId = await this.getRequisitionsByIssueIds([
      issueId,
    ]);

    return inventoryIssueResSchema.parse({
      ...inventoryIssue,
      files: inventoryIssue.files.map((issueFile) => issueFile.file),
      requisition: requisitionByIssueId.get(issueId) ?? null,
    });
  }

  /** "PO / Lý do" dùng chung quy tắc với cột của danh sách (`resolvePoOrReason`); người lãnh in ra
   * là `requesterBy` của phiếu lãnh sinh ra phiếu xuất. Phê duyệt là người duyệt phiếu lãnh đó (phiếu
   * xuất không có bước duyệt riêng), Xác nhận xuất kho là người ghi sổ phiếu xuất. */
  async exportInventoryIssuePdf(issueId: string): Promise<StreamableFile> {
    const [inventoryIssue, requisition] = await Promise.all([
      this.db.query.inventoryIssues.findFirst({
        where: { id: issueId },
        with: {
          productionOrder: {
            with: { order: { columns: { buyerPoNo: true } } },
          },
          productionJob: true,
          department: true,
          requesterBy: true,
          creatorBy: true,
          posterBy: true,
          items: {
            with: { item: true, unit: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      }),
      this.db.query.inventoryRequisitions.findFirst({
        where: { inventoryIssueId: issueId },
        with: { approverBy: true },
      }),
    ]);

    if (!inventoryIssue) {
      throw new AppException(ErrorCode.E096, HttpStatus.NOT_FOUND);
    }

    const context = {
      code: inventoryIssue.code,
      requisition_code: requisition?.code ?? '',
      issue_date: format(inventoryIssue.issueDate, 'dd/MM/yyyy', {
        in: vnZone,
      }),
      department_name: inventoryIssue.department?.name ?? '',
      requester_name: inventoryIssue.requesterBy?.fullName ?? '',
      creator_name: inventoryIssue.creatorBy?.fullName ?? '',
      creator_date: format(inventoryIssue.createdAt, 'dd/MM/yyyy', {
        in: vnZone,
      }),
      approver_name: requisition?.approverBy?.fullName ?? '',
      approver_date: requisition?.approvedAt
        ? format(requisition.approvedAt, 'dd/MM/yyyy', { in: vnZone })
        : '',
      poster_name: inventoryIssue.posterBy?.fullName ?? '',
      poster_date: inventoryIssue.postedAt
        ? format(inventoryIssue.postedAt, 'dd/MM/yyyy', { in: vnZone })
        : '',
      source:
        resolvePoOrReason(
          requisition ?? null,
          inventoryIssue.productionOrder?.order.buyerPoNo ?? null,
          inventoryIssue.note,
        ) ?? '',
      job_code: inventoryIssue.productionJob?.code ?? '',
      issue_items: inventoryIssue.items.map((issueItem, index) => ({
        stt: index + 1,
        item_code: issueItem.item.code,
        item_name: issueItem.item.name,
        unit_name: issueItem.unit.name,
        quantity: formatDecimal(issueItem.quantity),
        note: issueItem.note ?? '',
      })),
    };

    const buffer = await this.pdfRendererService.render(
      FormTemplateType.STOCK_OUT_SLIP,
      context,
    );

    const fileName = buildFormPdfFileName(
      FormTemplateType.STOCK_OUT_SLIP,
      inventoryIssue.code,
    );
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  async createInventoryIssue(
    body: CreateInventoryIssueReq,
    userId: string,
  ): Promise<void> {
    this.ensureNotDirectProductionIssue(body.issueType);
    const baseUnitByItemId = await this.ensureItemsValid(body.items);
    await this.ensureReferencesValid(body);

    const { items: itemsToCreate, ...issueFields } = body;

    await this.db.transaction(async (tx) => {
      const year = vnZone(body.issueDate).getFullYear();
      const code = await generateDocumentCode(
        tx,
        DocumentType.INVENTORY_ISSUE,
        year,
      );

      const [inventoryIssue] = await tx
        .insert(inventoryIssues)
        .values({ ...issueFields, code, createdBy: userId })
        .returning();

      await this.createIssueItems(
        tx,
        inventoryIssue.id,
        itemsToCreate,
        baseUnitByItemId,
      );
    });
  }

  async updateInventoryIssue(
    issueId: string,
    body: UpdateInventoryIssueReq,
  ): Promise<void> {
    const draftIssue = await this.ensureIssueDraft(issueId);
    if (draftIssue.outboundOrderId) {
      throw new AppException(ErrorCode.E319, HttpStatus.CONFLICT);
    }
    // Phiếu sinh từ phiếu lãnh: sửa dòng thì "đã lãnh" lệch với hàng thực xuất.
    if (draftIssue.issueType === InventoryIssueType.PRODUCTION) {
      throw new AppException(ErrorCode.E235, HttpStatus.CONFLICT);
    }

    this.ensureNotDirectProductionIssue(body.issueType);
    const baseUnitByItemId = await this.ensureItemsValid(body.items);
    await this.ensureReferencesValid(body);

    const { items: itemsToReplace, ...issueFields } = body;

    await this.db.transaction(async (tx) => {
      // Body chỉ có `items` thì không còn cột nào để set.
      if (hasFields(issueFields)) {
        await tx
          .update(inventoryIssues)
          .set(issueFields)
          .where(eq(inventoryIssues.id, issueId));
      }

      await this.replaceIssueItems(
        tx,
        issueId,
        itemsToReplace,
        baseUnitByItemId,
      );
    });
  }

  /** Phiếu do phiếu lãnh sinh ra (`inventoryRequisitions.inventoryIssueId`) bị chặn xoá (`E235`):
   * FK `set null` sẽ âm thầm gỡ liên kết, để phiếu lãnh kẹt `APPROVED` mà không còn PXK. Đường đúng
   * là `InventoryRequisitionsService.cancelInventoryRequisition`. Phiếu sinh từ DO bị chặn `E319`
   * vì lý do tương tự: huỷ phiếu để huỷ DO. */
  async deleteInventoryIssue(issueId: string): Promise<void> {
    const draftIssue = await this.ensureIssueDraft(issueId);
    if (draftIssue.outboundOrderId) {
      throw new AppException(ErrorCode.E319, HttpStatus.CONFLICT);
    }

    const [generatingRequisition] = await this.db
      .select({ id: inventoryRequisitions.id })
      .from(inventoryRequisitions)
      .where(eq(inventoryRequisitions.inventoryIssueId, issueId))
      .limit(1);
    if (generatingRequisition) {
      throw new AppException(ErrorCode.E235, HttpStatus.CONFLICT);
    }

    await this.db
      .delete(inventoryIssues)
      .where(eq(inventoryIssues.id, issueId));
  }

  /** `DRAFT → POSTED` — ghi sổ qua `InventoryPostingService`, sau đó phiếu bất biến.
   *
   * Rules:
   * - `issueType = PRODUCTION` bị chặn (`E203`) khi vật tư còn IQC chưa xử lý xong.
   * - Phiếu do phiếu lãnh sinh ra (`inventoryRequisitions.inventoryIssueId`) thì phiếu lãnh đó
   *   chuyển sang `ISSUED` cùng transaction.
   * - Phiếu sinh từ DO (`outboundOrderId`) thì DO phải đang `PENDING_DELIVERY` (`E237`), chuyển
   *   `DELIVERED` cùng transaction và đóng đơn hàng đã giao đủ.
   *
   * See `docs/CODEMAPS/inventory.md`. */
  async postInventoryIssue(
    issueId: string,
    body: PostInventoryIssueReq,
    userId: string,
  ): Promise<void> {
    // Kiểm file tồn tại và đánh dấu đã dùng trước transaction, cùng khuôn `postSupplierReturn`.
    if (body.fileIds?.length) {
      await this.filesService.linkFiles(body.fileIds);
    }

    await this.db.transaction(async (tx) => {
      const lockedOutboundOrder = await this.lockOutboundOrderOfIssue(
        tx,
        issueId,
      );
      const inventoryIssue = await this.getInventoryIssueForUpdate(tx, issueId);

      if (inventoryIssue.status !== InventoryDocumentStatus.DRAFT) {
        throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
      }

      if (
        lockedOutboundOrder &&
        lockedOutboundOrder.status !== OutboundOrderStatus.PENDING_DELIVERY
      ) {
        throw new AppException(ErrorCode.E237, HttpStatus.CONFLICT);
      }

      const itemsToPost = await tx.query.inventoryIssueItems.findMany({
        where: { issueId },
      });

      if (inventoryIssue.issueType === InventoryIssueType.PRODUCTION) {
        const hasPendingIqc = await hasPendingIqcForItems(tx, {
          itemIds: itemsToPost.map((item) => item.itemId),
        });
        if (hasPendingIqc) {
          throw new AppException(ErrorCode.E203, HttpStatus.CONFLICT);
        }
      }

      // Phiếu sinh từ DO được tạo lúc duyệt, kho có thể ghi sổ nhiều ngày sau: bút toán phải mang
      // ngày xuất thật, không phải ngày duyệt.
      const issueDate = lockedOutboundOrder
        ? new Date()
        : inventoryIssue.issueDate;

      await this.inventoryPostingService.postDocument(tx, {
        referenceType: InventoryReferenceType.INVENTORY_ISSUE,
        referenceId: issueId,
        transactionDate: issueDate,
        createdBy: userId,
        lines: itemsToPost.map((item) => ({
          itemId: item.itemId,
          qualityStatus: item.qualityStatus,
          signedQuantity: -item.quantity,
          type: issueTypeTransactionType[inventoryIssue.issueType],
          orderItemId: item.orderItemId,
        })),
      });

      await tx
        .update(inventoryIssues)
        .set({
          status: InventoryDocumentStatus.POSTED,
          issueDate,
          postedBy: userId,
          postedAt: new Date(),
          postNote: body.note ?? null,
        })
        .where(eq(inventoryIssues.id, issueId));

      if (body.fileIds?.length) {
        await tx
          .insert(inventoryIssueFiles)
          .values(
            [...new Set(body.fileIds)].map((fileId) => ({ issueId, fileId })),
          );
      }

      await tx
        .update(inventoryRequisitions)
        .set({
          status: InventoryRequisitionStatus.ISSUED,
          issuedBy: userId,
          issuedAt: new Date(),
        })
        .where(eq(inventoryRequisitions.inventoryIssueId, issueId));

      if (lockedOutboundOrder) {
        await tx
          .update(outboundOrders)
          .set({ status: OutboundOrderStatus.DELIVERED })
          .where(eq(outboundOrders.id, lockedOutboundOrder.id));

        await closeOrdersIfFullyDelivered(
          tx,
          itemsToPost.flatMap((item) =>
            item.orderItemId ? [item.orderItemId] : [],
          ),
        );
      }
    });
  }

  /** `DRAFT → CANCELLED`. `POSTED` bất biến, không có đường đảo bút toán như `inventory-adjustments`
   * (`docs/CODEMAPS/inventory.md`). Phiếu do phiếu lãnh sinh ra thì huỷ luôn phiếu lãnh đó — ngược
   * chiều với `InventoryRequisitionsService.cancelInventoryRequisition`. Phiếu sinh từ DO huỷ luôn
   * DO đó (giải phóng giữ chỗ), nên người huỷ cũng phải có quyền sửa DO (`canCancelOutboundOrder`,
   * `E033`). See `docs/CODEMAPS/sales.md`. */
  async cancelInventoryIssue(
    issueId: string,
    canCancelOutboundOrder: boolean,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const lockedOutboundOrder = await this.lockOutboundOrderOfIssue(
        tx,
        issueId,
      );
      const inventoryIssue = await this.getInventoryIssueForUpdate(tx, issueId);

      if (inventoryIssue.status !== InventoryDocumentStatus.DRAFT) {
        throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
      }

      if (lockedOutboundOrder && !canCancelOutboundOrder) {
        throw new AppException(ErrorCode.E033, HttpStatus.FORBIDDEN);
      }

      if (
        lockedOutboundOrder &&
        lockedOutboundOrder.status !== OutboundOrderStatus.PENDING_DELIVERY
      ) {
        throw new AppException(ErrorCode.E237, HttpStatus.CONFLICT);
      }

      await tx
        .update(inventoryIssues)
        .set({ status: InventoryDocumentStatus.CANCELLED })
        .where(eq(inventoryIssues.id, issueId));

      await tx
        .update(inventoryRequisitions)
        .set({ status: InventoryRequisitionStatus.CANCELLED })
        .where(eq(inventoryRequisitions.inventoryIssueId, issueId));

      if (lockedOutboundOrder) {
        await tx
          .update(outboundOrders)
          .set({ status: OutboundOrderStatus.CANCELLED })
          .where(eq(outboundOrders.id, lockedOutboundOrder.id));
      }
    });
  }

  private async createIssueItems(
    tx: DbTransaction,
    issueId: string,
    items: InventoryIssueItemReq[],
    baseUnitByItemId: Map<string, string>,
  ): Promise<void> {
    await tx.insert(inventoryIssueItems).values(
      items.map((item) => ({
        ...item,
        issueId,
        unitId: item.unitId ?? baseUnitByItemId.get(item.itemId)!,
      })),
    );
  }

  private async replaceIssueItems(
    tx: DbTransaction,
    issueId: string,
    items: InventoryIssueItemReq[],
    baseUnitByItemId: Map<string, string>,
  ): Promise<void> {
    await tx
      .delete(inventoryIssueItems)
      .where(eq(inventoryIssueItems.issueId, issueId));

    await this.createIssueItems(tx, issueId, items, baseUnitByItemId);
  }

  /** Mặt hàng của mỗi dòng phải tồn tại (`E100`), và `orderItemId` (nếu có) chỉ hợp lệ trên dòng
   * item FG + phải khớp đúng `itemId` của dòng đơn hàng đó (`E107`). Không kiểm loại kho ↔ loại
   * hàng — cố ý. Trả về `itemId → unitId gốc` để mặc định `unitId` hiển thị khi payload không gửi,
   * tránh round-trip kiểm tồn tại item lần hai. */
  private async ensureItemsValid(
    itemsToValidate: InventoryIssueItemReq[],
  ): Promise<Map<string, string>> {
    const itemIds = [...new Set(itemsToValidate.map((item) => item.itemId))];
    const orderItemIds = [
      ...new Set(
        itemsToValidate
          .map((item) => item.orderItemId)
          .filter((id): id is string => !!id),
      ),
    ];

    const [foundItems, foundOrderItems] = await Promise.all([
      this.db.query.items.findMany({
        columns: { id: true, type: true, unitId: true },
        where: { id: { in: itemIds }, deletedAt: { isNull: true } },
      }),
      orderItemIds.length
        ? this.db.query.orderItems.findMany({
            columns: { id: true, itemId: true },
            where: { id: { in: orderItemIds } },
          })
        : Promise.resolve<Array<{ id: string; itemId: string }>>([]),
    ]);

    const itemById = new Map(foundItems.map((item) => [item.id, item]));
    const orderItemById = new Map(foundOrderItems.map((oi) => [oi.id, oi]));

    for (const item of itemsToValidate) {
      const found = itemById.get(item.itemId);
      if (!found) {
        throw new AppException(ErrorCode.E100, HttpStatus.NOT_FOUND);
      }
      if (item.orderItemId) {
        if (found.type !== ItemType.FG) {
          throw new AppException(ErrorCode.E107, HttpStatus.BAD_REQUEST);
        }
        const orderItem = orderItemById.get(item.orderItemId);
        if (!orderItem || orderItem.itemId !== item.itemId) {
          throw new AppException(ErrorCode.E107, HttpStatus.BAD_REQUEST);
        }
      }
    }

    return new Map(foundItems.map((item) => [item.id, item.unitId]));
  }

  private async ensureReferencesValid(body: {
    productionOrderId?: string;
    productionJobId?: string;
    departmentId?: string;
    requestedBy?: string;
  }): Promise<void> {
    const [productionOrder, productionJob, department, requester] =
      await Promise.all([
        body.productionOrderId
          ? this.db.query.productionOrders.findFirst({
              columns: { id: true },
              where: { id: body.productionOrderId },
            })
          : Promise.resolve(true),
        body.productionJobId
          ? this.db.query.productionJobs.findFirst({
              columns: { id: true },
              where: { id: body.productionJobId },
            })
          : Promise.resolve(true),
        body.departmentId
          ? this.db.query.departments.findFirst({
              columns: { id: true },
              where: { id: body.departmentId },
            })
          : Promise.resolve(true),
        body.requestedBy
          ? this.db.query.users.findFirst({
              columns: { id: true },
              where: { id: body.requestedBy, deletedAt: { isNull: true } },
            })
          : Promise.resolve(true),
      ]);

    if (!productionOrder || !productionJob || !department || !requester) {
      throw new AppException(ErrorCode.E107, HttpStatus.BAD_REQUEST);
    }
  }

  /** Khoá dòng phiếu (`FOR UPDATE`) rồi trả về — chỉ gọi bên trong transaction, bằng chính `tx`,
   * vì khoá nhả ngay khi transaction kết thúc. Nhờ đó hai lệnh `post`/`cancel` gọi trùng lên cùng
   * phiếu không cùng lọt qua kiểm trạng thái và trừ tồn hai lần. */
  private async getInventoryIssueForUpdate(tx: DbTransaction, issueId: string) {
    const [inventoryIssue] = await tx
      .select()
      .from(inventoryIssues)
      .where(eq(inventoryIssues.id, issueId))
      .for('update');

    if (!inventoryIssue) {
      throw new AppException(ErrorCode.E096, HttpStatus.NOT_FOUND);
    }

    return inventoryIssue;
  }

  /** Khoá DO của phiếu (nếu có) trước khi khoá phiếu, cùng thứ tự với `cancelOutboundOrder` (khoá
   * DO rồi mới sửa phiếu) để hai đường huỷ/ghi sổ đồng thời không khoá chéo nhau. */
  private async lockOutboundOrderOfIssue(tx: DbTransaction, issueId: string) {
    const [linkedIssue] = await tx
      .select({ outboundOrderId: inventoryIssues.outboundOrderId })
      .from(inventoryIssues)
      .where(eq(inventoryIssues.id, issueId));

    if (!linkedIssue?.outboundOrderId) return null;

    const [outboundOrder] = await tx
      .select({ id: outboundOrders.id, status: outboundOrders.status })
      .from(outboundOrders)
      .where(eq(outboundOrders.id, linkedIssue.outboundOrderId))
      .for('update');

    return outboundOrder ?? null;
  }

  private async ensureIssueExists(issueId: string) {
    const existing = await this.db.query.inventoryIssues.findFirst({
      where: { id: issueId },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E096, HttpStatus.NOT_FOUND);
    }

    return existing;
  }

  /** `issueType = PRODUCTION` chỉ được sinh khi duyệt phiếu lãnh
   * (`POST /inventory-requisitions/:requisitionId/approve`); lập/sửa tay ở đây bị chặn (`E234`).
   * See `docs/CODEMAPS/inventory.md`, mục "State flows" (Requisition). */
  private ensureNotDirectProductionIssue(
    issueType: InventoryIssueType | undefined,
  ): void {
    if (issueType === InventoryIssueType.PRODUCTION) {
      throw new AppException(ErrorCode.E234, HttpStatus.BAD_REQUEST);
    }
  }

  private async ensureIssueDraft(issueId: string) {
    const inventoryIssue = await this.ensureIssueExists(issueId);

    if (inventoryIssue.status !== InventoryDocumentStatus.DRAFT) {
      throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
    }

    return inventoryIssue;
  }
}
