import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  count,
  eq,
  gte,
  inArray,
  lt,
  notInArray,
  sql,
  sum,
} from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';
import { randomUUID } from 'node:crypto';

import { roundDecimal } from '../../common/utils/decimal.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { exclusiveEndOfDay, startOfVnDay } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  ncrCostLines,
  ncrFiles,
  ncrLogs,
  NcrLogAction,
  NcrOriginType,
  ncrs,
  type NcrSelect,
  NcrStatus,
  NcrType,
  OperationType,
  ProductionJobBomItemType,
  productionJobOperations,
  productionJobs,
  ProductionJobStatus,
  ProductionOrderLogAction,
  productionOrderLogs,
  ProductionOrderNcrAction,
  productionOrders,
  ProductionOrderSourceType,
  ProductionOrderStatus,
  QualityInspectionStatus,
  QualityInspectionType,
  qualityInspections,
  SuppliedByParty,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import type { UpdateDocumentFilesReq } from '../files/schemas/update-document-files.req.schema.js';
import { FilesService } from '../files/files.service.js';
import { generateOqcCode, getJobFinalOperation } from '../oqc/oqc.query.js';
import {
  buildJobPlan,
  type RemakeSnapshotOptions,
} from '../production-jobs/production-job-snapshot.query.js';
import {
  ncrCoveredRejectedQuantity,
  syncJobSuspension,
} from '../production-jobs/production-jobs.query.js';
import { ProductionJobsService } from '../production-jobs/production-jobs.service.js';
import type { CreateNcrProductionOrderReq } from './schemas/create-ncr-production-order.req.schema.js';
import type { CreateNcrReq } from './schemas/create-ncr.req.schema.js';
import type { GetNcrsReq } from './schemas/get-ncrs.req.schema.js';
import type { RejectNcrReq } from './schemas/reject-ncr.req.schema.js';
import type { RequestNcrOqcReq } from './schemas/request-ncr-oqc.req.schema.js';
import type { SaveNcrCostLinesReq } from './schemas/save-ncr-cost-lines.req.schema.js';
import type { UpdateNcrReq } from './schemas/update-ncr.req.schema.js';
import { getNcrRequestedReinspectionQty, getNcrTrace } from './ncrs.query.js';
import { generateNcrCode } from './ncrs.write.js';
import { z } from 'zod';
import {
  ncrDetailResSchema,
  type NcrDetailRes,
} from './schemas/ncr-detail.res.schema.js';
import {
  ncrOperationResSchema,
  type NcrOperationRes,
} from './schemas/ncr-operation.res.schema.js';
import {
  ncrSummaryResSchema,
  type NcrSummaryRes,
} from './schemas/ncr-summary.res.schema.js';
import { ncrResSchema, type NcrRes } from './schemas/ncr.res.schema.js';

const ncrListRelations = {
  item: true,
  partner: true,
  order: true,
  productionJob: true,
  productionJobOperation: true,
  department: true,
  approverBy: true,
} as const;

/** SL cần xử lý sau phân tích (sửa chữa + làm mới) — phần còn lại của `ngQty` chỉ ghi nhận. */
function getProcessingQty(ncr: Pick<NcrSelect, 'reworkQty' | 'remakeQty'>) {
  return ncr.reworkQty + ncr.remakeQty;
}

@Injectable()
export class NcrsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly productionJobsService: ProductionJobsService,
    private readonly filesService: FilesService,
  ) {}

  async getNcrs(query: GetNcrsReq): Promise<OffsetPaginatedDto<NcrRes>> {
    const [pagedNcrs, [{ total }]] = await Promise.all([
      this.db.query.ncrs.findMany({
        where: {
          RAW: (table) => this.buildNcrFilters(query, table) ?? EmptyFilter,
        },
        with: ncrListRelations,
        orderBy: { createdAt: 'desc' },
        limit: query.limit,
        offset: getOffset(query),
      }),
      this.db
        .select({ total: count() })
        .from(ncrs)
        .where(this.buildNcrFilters(query, ncrs)),
    ]);

    return new OffsetPaginatedDto(
      z.array(ncrResSchema).parse(pagedNcrs),
      new OffsetPaginationDto(total, query),
    );
  }

  async getNcrSummary(query: GetNcrsReq): Promise<NcrSummaryRes> {
    const [summary] = await this.db
      .select({
        count: count(),
        totalNgQty: sum(ncrs.ngQty).mapWith(Number),
      })
      .from(ncrs)
      .where(this.buildNcrFilters(query, ncrs));

    return ncrSummaryResSchema.parse({
      ...summary,
      totalNgQty: summary.totalNgQty ?? 0,
    });
  }

  /** Bộ lọc chung của danh sách và dòng tổng, để hai nơi không lệch nhau. `table` là bảng `ncrs`
   * hoặc alias của nó trong RQB. */
  private buildNcrFilters(query: GetNcrsReq, table: typeof ncrs) {
    return and(
      query.q ? unaccentILike(table.code, containsPattern(query.q)) : undefined,
      query.status ? eq(table.status, query.status) : undefined,
      query.type ? eq(table.type, query.type) : undefined,
      query.departmentId
        ? eq(table.departmentId, query.departmentId)
        : undefined,
      query.partnerId ? eq(table.partnerId, query.partnerId) : undefined,
      query.productionJobId
        ? eq(table.productionJobId, query.productionJobId)
        : undefined,
      // NCR không lưu LSX: đi qua Job.
      query.productionOrderId
        ? inArray(
            table.productionJobId,
            this.db
              .select({ id: productionJobs.id })
              .from(productionJobs)
              .where(
                eq(productionJobs.productionOrderId, query.productionOrderId),
              ),
          )
        : undefined,
      query.createdStartDate
        ? gte(table.createdAt, startOfVnDay(query.createdStartDate))
        : undefined,
      query.createdEndDate
        ? lt(table.createdAt, exclusiveEndOfDay(query.createdEndDate))
        : undefined,
    );
  }

  async getNcr(ncrId: string): Promise<NcrDetailRes> {
    const ncr = await this.db.query.ncrs.findFirst({
      where: { id: ncrId },
      with: {
        ...ncrListRelations,
        item: { with: { imageFile: true } },
        costLines: { orderBy: { sortOrder: 'asc' } },
        productionOrders: true,
        logs: { with: { performerBy: true }, orderBy: { createdAt: 'desc' } },
        files: { with: { file: true } },
      },
    });
    if (!ncr) {
      throw new AppException(ErrorCode.E300, HttpStatus.NOT_FOUND);
    }

    const totalCost = ncr.costLines.reduce((sum, line) => sum + line.amount, 0);
    const trace = await getNcrTrace(this.db, ncr);

    return ncrDetailResSchema.parse({
      ...ncr,
      files: ncr.files.map((ncrFile) => ncrFile.file),
      totalCost,
      ...trace,
    });
  }

  /** Công đoạn của sản phẩm (routing + BOM) để chọn công đoạn sửa chữa — suy từ kế hoạch Job giả
   * định, không ghi gì. */
  async getNcrOperations(ncrId: string): Promise<NcrOperationRes[]> {
    const ncr = await this.ensureNcrExists(ncrId);
    const plan = await buildJobPlan(this.db, {
      id: randomUUID(),
      itemId: ncr.itemId,
      quantity: 1,
      ngPercent: 0,
    });

    const operationById = new Map(
      plan.operations.map((operation) => [operation.operationId, operation]),
    );

    return z.array(ncrOperationResSchema).parse([...operationById.values()]);
  }

  /** Công đoạn sửa chữa phải nằm trong danh sách `getNcrOperations` của chính NCR (`E345`). */
  private async ensureReworkOperationsBelongToItem(
    ncrId: string,
    reworkOperationIds: string[],
  ): Promise<void> {
    const itemOperations = await this.getNcrOperations(ncrId);
    const itemOperationIds = new Set(
      itemOperations.map((itemOperation) => itemOperation.operationId),
    );

    if (
      reworkOperationIds.some(
        (reworkOperationId) => !itemOperationIds.has(reworkOperationId),
      )
    ) {
      throw new AppException(ErrorCode.E345, HttpStatus.BAD_REQUEST);
    }
  }

  /**
   * Job làm mới cụm của NCR công đoạn: chạy các bước của cụm tới bước NG.
   *
   * Rules:
   * - Công đoạn NG chưa biết bước BOM (Job cũ), BOM cụm không còn bước đó, hoặc bước cuối của Job
   *   làm mới là gia công ngoài (SL đạt do OS-IN ghi nên không cộng lại được) thì `E382`.
   * - Cụm có vật tư khách cấp, kể cả trộn hai nguồn, không làm mới (`E381`): chỉ chấp nhận đặc biệt.
   */
  private async getRemakeSnapshotOptions(
    ncr: NcrSelect,
  ): Promise<RemakeSnapshotOptions> {
    const ngOperation = await this.db.query.productionJobOperations.findFirst({
      columns: { productOperationId: true },
      where: { id: ncr.productionJobOperationId! },
    });
    if (!ngOperation?.productOperationId) {
      throw new AppException(ErrorCode.E382, HttpStatus.BAD_REQUEST);
    }

    const options = { ngProductOperationId: ngOperation.productOperationId };
    const plan = await buildJobPlan(
      this.db,
      { id: randomUUID(), itemId: ncr.itemId, quantity: 1, ngPercent: 0 },
      options,
    );
    const finalNode = plan.bomItems.find(
      (bomItem) => bomItem.itemType === ProductionJobBomItemType.FG,
    );
    const finalOperations = plan.operations.filter(
      (operation) => operation.productionJobBomItemId === finalNode?.id,
    );
    if (finalOperations.at(-1)?.type === OperationType.OUTSOURCE) {
      throw new AppException(ErrorCode.E382, HttpStatus.BAD_REQUEST);
    }
    if (
      plan.bomItems.some(
        (bomItem) => bomItem.suppliedBy === SuppliedByParty.PARTNER,
      )
    ) {
      throw new AppException(ErrorCode.E381, HttpStatus.BAD_REQUEST);
    }

    return options;
  }

  private async ensureItemExists(itemId: string): Promise<void> {
    const item = await this.db.query.items.findFirst({
      columns: { id: true },
      where: { id: itemId, deletedAt: { isNull: true } },
    });

    if (!item) {
      throw new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND);
    }
  }

  async createNcr(body: CreateNcrReq, userId: string): Promise<void> {
    if (body.type === NcrType.PARTNER) {
      if (!body.partnerId) {
        throw new AppException(ErrorCode.E304, HttpStatus.BAD_REQUEST);
      }
      if (!body.departmentId) {
        throw new AppException(ErrorCode.E302, HttpStatus.BAD_REQUEST);
      }
    }

    await this.ensureItemExists(body.itemId);

    await this.db.transaction(async (tx) => {
      const operationOrigin = body.productionJobOperationId
        ? await this.getOperationOrigin(tx, body)
        : undefined;
      const origin = operationOrigin ?? {
        originType: NcrOriginType.MANUAL,
        ngQty: body.ngQty ?? 0,
      };
      const code = await generateNcrCode(tx, new Date());
      const [ncr] = await tx
        .insert(ncrs)
        .values({
          ...body,
          ...origin,
          code,
          createdBy: userId,
        })
        .returning({ id: ncrs.id });

      await this.log(tx, ncr.id, NcrLogAction.CREATED, 'Tạo NCR', userId);

      if (operationOrigin) {
        await syncJobSuspension(tx, operationOrigin.productionJobId, userId);
      }
    });
  }

  /**
   * NCR lập từ một công đoạn của Job đang chạy (có NG hay chưa đều được): Job, sản phẩm và đơn hàng
   * lấy theo công đoạn. `ngQty` không vượt phần NG của công đoạn chưa được NCR nào phủ (`E379`).
   */
  private async getOperationOrigin(tx: DbTransaction, body: CreateNcrReq) {
    const operation = await tx.query.productionJobOperations.findFirst({
      where: { id: body.productionJobOperationId },
      with: {
        bomItem: true,
        productionJob: { with: { productionOrder: true } },
      },
    });
    const { productionJob } = operation ?? {};

    if (!operation || !productionJob?.productionOrder) {
      throw new AppException(ErrorCode.E091, HttpStatus.NOT_FOUND);
    }
    // Job làm lại của NCR (LSX phụ) không lập NCR công đoạn.
    if (
      productionJob.productionOrder.ncrAction !== null ||
      (productionJob.status !== ProductionJobStatus.IN_PROGRESS &&
        productionJob.status !== ProductionJobStatus.SUSPENDED)
    ) {
      throw new AppException(ErrorCode.E087, HttpStatus.CONFLICT);
    }

    const [{ coveredQty }] = await tx
      .select({ coveredQty: sum(ncrCoveredRejectedQuantity).mapWith(Number) })
      .from(ncrs)
      .where(eq(ncrs.productionJobOperationId, operation.id));
    const uncoveredQty = roundDecimal(
      Math.max(operation.rejectedQuantity - (coveredQty ?? 0), 0),
    );
    const ngQty = body.ngQty ?? uncoveredQty;

    if (ngQty > uncoveredQty) {
      throw new AppException(ErrorCode.E379, HttpStatus.BAD_REQUEST);
    }

    return {
      originType: NcrOriginType.OPERATION,
      type: NcrType.INTERNAL,
      itemId: operation.bomItem.itemId ?? body.itemId,
      productionJobId: productionJob.id,
      orderId: productionJob.productionOrder.orderId,
      ngQty,
    };
  }

  async updateNcr(
    ncrId: string,
    body: UpdateNcrReq,
    userId: string,
  ): Promise<void> {
    const ncr = await this.ensureNcrExists(ncrId);
    this.ensureStatus(ncr, [NcrStatus.OPEN, NcrStatus.REJECTED]);

    // Chỉ NCR tạo tay hoặc từ công đoạn sửa tay `ngQty`; NCR sinh từ OQC giữ SL NG đã sàng lọc.
    // Form gửi lại giá trị cũ thì bỏ qua, chỉ chặn khi đổi.
    const isNgEditable =
      ncr.originType === NcrOriginType.MANUAL ||
      ncr.originType === NcrOriginType.OPERATION;
    if (!isNgEditable && body.ngQty !== undefined && body.ngQty !== ncr.ngQty) {
      throw new AppException(ErrorCode.E349, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    const ngQty = isNgEditable ? (body.ngQty ?? ncr.ngQty) : ncr.ngQty;
    const reworkQty = body.reworkQty ?? ncr.reworkQty;
    const remakeQty = body.remakeQty ?? ncr.remakeQty;
    const specialAcceptQty = body.specialAcceptQty ?? ncr.specialAcceptQty;
    if (reworkQty + remakeQty + specialAcceptQty > ngQty) {
      throw new AppException(ErrorCode.E303, HttpStatus.BAD_REQUEST);
    }
    // NCR công đoạn chưa sửa chữa được; làm mới cụm thì kiểm cụm làm mới được không.
    if (ncr.originType === NcrOriginType.OPERATION) {
      if (reworkQty > 0) {
        throw new AppException(ErrorCode.E380, HttpStatus.BAD_REQUEST);
      }
      if (remakeQty > 0) {
        await this.getRemakeSnapshotOptions(ncr);
      }
    }

    if (body.reworkOperationIds?.length) {
      await this.ensureReworkOperationsBelongToItem(
        ncrId,
        body.reworkOperationIds,
      );
    }

    await this.db.transaction(async (tx) => {
      const updatedNcrs = await tx
        .update(ncrs)
        .set({
          ngQty,
          reworkQty,
          remakeQty,
          specialAcceptQty,
          defectDescription: body.defectDescription,
          rootCause: body.rootCause,
          correctiveAction: body.correctiveAction,
          preventiveAction: body.preventiveAction,
          departmentId: body.departmentId,
          reworkOperationIds: body.reworkOperationIds,
        })
        .where(
          and(
            eq(ncrs.id, ncrId),
            inArray(ncrs.status, [NcrStatus.OPEN, NcrStatus.REJECTED]),
          ),
        )
        .returning({ id: ncrs.id });
      if (!updatedNcrs.length) {
        throw new AppException(ErrorCode.E301, HttpStatus.CONFLICT);
      }

      await this.log(tx, ncrId, NcrLogAction.UPDATED, 'Cập nhật NCR', userId);
      await this.syncOperationJob(tx, ncr, userId);
    });
  }

  /** Khoá dòng NCR để việc đóng phiếu không chen được vào giữa lúc kiểm trạng thái và lúc ghi. */
  async updateNcrFiles(
    ncrId: string,
    body: UpdateDocumentFilesReq,
  ): Promise<void> {
    const fileIds = [...new Set(body.fileIds)];
    await this.filesService.linkFiles(fileIds);

    await this.db.transaction(async (tx) => {
      const [ncr] = await tx
        .select({ status: ncrs.status })
        .from(ncrs)
        .where(eq(ncrs.id, ncrId))
        .for('update');
      if (!ncr) {
        throw new AppException(ErrorCode.E300, HttpStatus.NOT_FOUND);
      }
      if (ncr.status === NcrStatus.CLOSED) {
        throw new AppException(ErrorCode.E301, HttpStatus.CONFLICT);
      }

      await tx
        .delete(ncrFiles)
        .where(
          and(eq(ncrFiles.ncrId, ncrId), notInArray(ncrFiles.fileId, fileIds)),
        );
      if (fileIds.length > 0) {
        await tx
          .insert(ncrFiles)
          .values(fileIds.map((fileId) => ({ ncrId, fileId })))
          .onConflictDoNothing();
      }
    });
  }

  async submitNcr(ncrId: string, userId: string): Promise<void> {
    const ncr = await this.ensureNcrExists(ncrId);
    this.ensureStatus(ncr, [NcrStatus.OPEN, NcrStatus.REJECTED]);

    if (!ncr.departmentId) {
      throw new AppException(ErrorCode.E302, HttpStatus.BAD_REQUEST);
    }
    if (!ncr.rootCause || !ncr.correctiveAction) {
      throw new AppException(ErrorCode.E309, HttpStatus.BAD_REQUEST);
    }
    if (ncr.reworkQty > 0 && !ncr.reworkOperationIds.length) {
      throw new AppException(ErrorCode.E310, HttpStatus.BAD_REQUEST);
    }

    await this.db.transaction(async (tx) => {
      await this.transitionStatus(
        tx,
        ncrId,
        [NcrStatus.OPEN, NcrStatus.REJECTED],
        NcrStatus.PENDING_APPROVAL,
        { submittedBy: userId, submittedAt: new Date(), rejectionReason: null },
      );

      await this.log(
        tx,
        ncrId,
        NcrLogAction.SUBMITTED,
        'Gửi Giám đốc duyệt',
        userId,
      );
    });
  }

  async approveNcr(ncrId: string, userId: string): Promise<void> {
    const ncr = await this.ensureNcrExists(ncrId);
    this.ensureStatus(ncr, [NcrStatus.PENDING_APPROVAL]);

    await this.db.transaction(async (tx) => {
      const isOperationNcr = ncr.originType === NcrOriginType.OPERATION;
      // NCR công đoạn không làm mới thì không có LSX phụ nên duyệt xong là đóng; có làm mới thì
      // đóng khi Job làm mới hoàn thành.
      const isClosedOnApprove = isOperationNcr && ncr.remakeQty === 0;
      const now = new Date();

      await this.transitionStatus(
        tx,
        ncrId,
        [NcrStatus.PENDING_APPROVAL],
        isClosedOnApprove ? NcrStatus.CLOSED : NcrStatus.APPROVED,
        {
          approvedBy: userId,
          approvedAt: now,
          ...(isClosedOnApprove && { closedAt: now }),
        },
      );

      await this.log(
        tx,
        ncrId,
        NcrLogAction.APPROVED,
        isOperationNcr && ncr.specialAcceptQty > 0
          ? `Duyệt NCR, chấp nhận đặc biệt ${ncr.specialAcceptQty}`
          : 'Duyệt NCR',
        userId,
      );

      if (isOperationNcr) {
        await this.acceptSpecially(tx, ncr);
        await this.syncOperationJob(tx, ncr, userId);
      }
    });
  }

  /** Chấp nhận đặc biệt: `specialAcceptQty` chuyển từ NG sang đạt của công đoạn (OK + NG giữ nguyên). */
  private async acceptSpecially(
    tx: DbTransaction,
    ncr: NcrSelect,
  ): Promise<void> {
    if (ncr.specialAcceptQty <= 0) {
      return;
    }

    // NG của công đoạn có thể đã nhỏ hơn SL chấp nhận (NCR sửa `ngQty` sau khi tạo).
    const updated = await tx
      .update(productionJobOperations)
      .set({
        completedQuantity: sql`${productionJobOperations.completedQuantity} + ${ncr.specialAcceptQty}`,
        rejectedQuantity: sql`${productionJobOperations.rejectedQuantity} - ${ncr.specialAcceptQty}`,
      })
      .where(
        and(
          eq(productionJobOperations.id, ncr.productionJobOperationId!),
          gte(productionJobOperations.rejectedQuantity, ncr.specialAcceptQty),
        ),
      )
      .returning({ id: productionJobOperations.id });

    if (updated.length === 0) {
      throw new AppException(ErrorCode.E379, HttpStatus.BAD_REQUEST);
    }
  }

  /** NCR công đoạn đổi trạng thái hoặc số liệu thì Job có thể phải treo hoặc chạy tiếp. */
  private async syncOperationJob(
    tx: DbTransaction,
    ncr: NcrSelect,
    userId: string,
  ): Promise<void> {
    if (ncr.productionJobOperationId) {
      await syncJobSuspension(tx, ncr.productionJobId!, userId);
    }
  }

  async rejectNcr(
    ncrId: string,
    body: RejectNcrReq,
    userId: string,
  ): Promise<void> {
    const ncr = await this.ensureNcrExists(ncrId);
    this.ensureStatus(ncr, [NcrStatus.PENDING_APPROVAL]);

    await this.db.transaction(async (tx) => {
      await this.transitionStatus(
        tx,
        ncrId,
        [NcrStatus.PENDING_APPROVAL],
        NcrStatus.REJECTED,
        { rejectionReason: body.reason },
      );

      await this.log(
        tx,
        ncrId,
        NcrLogAction.REJECTED,
        `Không duyệt: ${body.reason}`,
        userId,
      );
      await this.syncOperationJob(tx, ncr, userId);
    });
  }

  /** NCR không có SL sửa chữa / làm mới (chỉ ghi nhận) — sau duyệt chỉ còn đóng. */
  async closeNcr(ncrId: string, userId: string): Promise<void> {
    const ncr = await this.ensureNcrExists(ncrId);
    this.ensureStatus(ncr, [NcrStatus.APPROVED]);
    if (getProcessingQty(ncr) > 0) {
      throw new AppException(ErrorCode.E301, HttpStatus.CONFLICT);
    }

    await this.db.transaction(async (tx) => {
      await this.transitionStatus(
        tx,
        ncrId,
        [NcrStatus.APPROVED],
        NcrStatus.CLOSED,
        { closedAt: new Date() },
      );

      await this.log(tx, ncrId, NcrLogAction.CLOSED, 'Đóng NCR', userId);
    });
  }

  /** "Không tạo LSX": NCR tự xử lý ngoài hệ thống, chuyển sang chờ OQC lại. */
  async completeWithoutProductionOrder(
    ncrId: string,
    userId: string,
  ): Promise<void> {
    await this.ensureProcessableNcr(ncrId, [NcrStatus.APPROVED]);

    await this.db.transaction(async (tx) => {
      await this.transitionStatus(
        tx,
        ncrId,
        [NcrStatus.APPROVED],
        NcrStatus.PENDING_QC,
      );

      await this.log(
        tx,
        ncrId,
        NcrLogAction.PENDING_QC,
        'Không tạo LSX — chờ OQC lại',
        userId,
      );
    });
  }

  /** LSX phụ: header `source_type = NCR` cùng `orderId` với đơn liên quan, duyệt luôn, 1 Job. Sửa
   * chữa → Job không cấp vật tư, chỉ chạy công đoạn đã chọn; làm mới → Job như LSX thường, riêng
   * NCR công đoạn chỉ làm cụm tới bước NG (`getRemakeSnapshotOptions`). */
  async createProductionOrder(
    ncrId: string,
    body: CreateNcrProductionOrderReq,
    userId: string,
  ): Promise<void> {
    const ncr = await this.ensureProcessableNcr(ncrId, [
      NcrStatus.APPROVED,
      NcrStatus.IN_PROGRESS,
    ]);
    const orderId = ncr.orderId;
    if (!orderId) {
      throw new AppException(ErrorCode.E305, HttpStatus.BAD_REQUEST);
    }

    const isRework = body.action === ProductionOrderNcrAction.REWORK;
    const quantity = isRework ? ncr.reworkQty : ncr.remakeQty;
    if (quantity <= 0) {
      throw new AppException(ErrorCode.E307, HttpStatus.BAD_REQUEST);
    }
    const isOperationNcr = ncr.originType === NcrOriginType.OPERATION;
    if (isOperationNcr && isRework) {
      throw new AppException(ErrorCode.E380, HttpStatus.BAD_REQUEST);
    }
    const remakeOptions = isOperationNcr
      ? await this.getRemakeSnapshotOptions(ncr)
      : undefined;

    await this.db.transaction(async (tx) => {
      // Khoá dòng NCR rồi mới kiểm trùng: hai yêu cầu đồng thời cùng qua kiểm tra ngoài transaction
      // sẽ cùng tạo LSX, vì `IN_PROGRESS → IN_PROGRESS` không đổi trạng thái để chặn bên sau.
      await tx
        .select({ id: ncrs.id })
        .from(ncrs)
        .where(eq(ncrs.id, ncrId))
        .for('update');

      const [existingProductionOrder] = await tx
        .select({ id: productionOrders.id })
        .from(productionOrders)
        .where(
          and(
            eq(productionOrders.ncrId, ncrId),
            eq(productionOrders.ncrAction, body.action),
          ),
        )
        .limit(1);
      if (existingProductionOrder) {
        throw new AppException(ErrorCode.E306, HttpStatus.CONFLICT);
      }

      const code = await generateDocumentCode(
        tx,
        DocumentType.PRODUCTION_ORDER,
      );
      const [productionOrder] = await tx
        .insert(productionOrders)
        .values({
          code,
          orderId,
          sourceType: ProductionOrderSourceType.NCR,
          ncrId,
          ncrAction: body.action,
          status: ProductionOrderStatus.APPROVED,
          approvedBy: userId,
          approvedAt: new Date(),
          createdBy: userId,
        })
        .returning({ id: productionOrders.id });

      await this.productionJobsService.createJobs(
        tx,
        { id: productionOrder.id, code, ncrId },
        new Map([[ncr.itemId, quantity]]),
        userId,
        isRework ? { operationIds: ncr.reworkOperationIds } : remakeOptions,
      );

      await tx.insert(productionOrderLogs).values({
        productionOrderId: productionOrder.id,
        action: ProductionOrderLogAction.CREATED,
        content: `Tạo LSX phụ từ ${ncr.code}`,
        performedBy: userId,
      });
      await this.transitionStatus(
        tx,
        ncrId,
        [NcrStatus.APPROVED, NcrStatus.IN_PROGRESS],
        NcrStatus.IN_PROGRESS,
      );
      await this.log(
        tx,
        ncrId,
        NcrLogAction.PRODUCTION_ORDER_CREATED,
        `Tạo LSX ${code} (${isRework ? 'sửa chữa' : 'làm mới'}, SL ${quantity})`,
        userId,
      );
    });
  }

  /** "Yêu cầu OQC lại" cho hàng đã xử lý ngoài LSX: tạo phiếu OQC `DRAFT` gắn Job gốc + NCR.
   * Không qua gate quota `E198`/`E176` của `OqcService.createOqcForJob` — lô sàng lọc ban đầu đã
   * chiếm hết quota, trần ở đây là SL xử lý của NCR trừ SL đã xin OQC lại (`E308`). */
  async requestOqc(
    ncrId: string,
    body: RequestNcrOqcReq,
    userId: string,
  ): Promise<void> {
    const ncr = await this.ensureProcessableNcr(ncrId, [
      NcrStatus.APPROVED,
      NcrStatus.PENDING_QC,
    ]);
    if (!ncr.productionJobId) {
      throw new AppException(ErrorCode.E311, HttpStatus.BAD_REQUEST);
    }

    const finalOperation = await getJobFinalOperation(
      this.db,
      ncr.productionJobId,
    );
    if (!finalOperation?.operationId) {
      throw new AppException(ErrorCode.E213, HttpStatus.BAD_REQUEST);
    }
    const operationId = finalOperation.operationId;

    await this.db.transaction(async (tx) => {
      // Khoá dòng NCR rồi mới tính SL còn được xin OQC: hai yêu cầu đồng thời cùng đọc một SL đã xin
      // sẽ cùng vượt trần `E308`.
      await tx
        .select({ id: ncrs.id })
        .from(ncrs)
        .where(eq(ncrs.id, ncrId))
        .for('update');

      const remainingQty =
        getProcessingQty(ncr) -
        (await getNcrRequestedReinspectionQty(tx, ncrId));
      const quantity = body.quantity ?? remainingQty;
      if (quantity <= 0 || quantity > remainingQty) {
        throw new AppException(ErrorCode.E308, HttpStatus.BAD_REQUEST);
      }

      const requestedAt = new Date();
      await tx.insert(qualityInspections).values({
        quantity,
        requestedAt,
        inspectionNo: await generateOqcCode(tx, requestedAt),
        inspectionType: QualityInspectionType.OQC,
        productionJobId: ncr.productionJobId,
        productionJobOperationId: operationId,
        itemId: ncr.itemId,
        ncrId,
        status: QualityInspectionStatus.DRAFT,
        createdBy: userId,
      });
      await this.transitionStatus(
        tx,
        ncrId,
        [NcrStatus.APPROVED, NcrStatus.PENDING_QC],
        NcrStatus.PENDING_QC,
      );
      await this.log(
        tx,
        ncrId,
        NcrLogAction.OQC_REQUESTED,
        `Yêu cầu OQC lại (SL ${quantity})`,
        userId,
      );
    });
  }

  /** Thay toàn bộ dòng dự toán — nhập tay, `amount = quantity × unitPrice`. */
  async saveCostLines(ncrId: string, body: SaveNcrCostLinesReq): Promise<void> {
    await this.ensureNcrExists(ncrId);

    await this.db.transaction(async (tx) => {
      await tx.delete(ncrCostLines).where(eq(ncrCostLines.ncrId, ncrId));

      if (!body.lines.length) {
        return;
      }
      await tx.insert(ncrCostLines).values(
        body.lines.map((line, index) => ({
          ncrId,
          kind: line.kind,
          description: line.description,
          itemId: line.itemId,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          amount: roundDecimal(line.quantity * line.unitPrice, 2),
          sortOrder: index,
        })),
      );
    });
  }

  /** Chỉ xử lý được khi NCR đúng trạng thái và có SL sửa chữa / làm mới. */
  private async ensureProcessableNcr(
    ncrId: string,
    statuses: NcrStatus[],
  ): Promise<NcrSelect> {
    const ncr = await this.ensureNcrExists(ncrId);
    this.ensureStatus(ncr, statuses);
    if (getProcessingQty(ncr) <= 0) {
      throw new AppException(ErrorCode.E307, HttpStatus.BAD_REQUEST);
    }

    return ncr;
  }

  private async ensureNcrExists(ncrId: string): Promise<NcrSelect> {
    const ncr = await this.db.query.ncrs.findFirst({
      where: { id: ncrId },
    });
    if (!ncr) {
      throw new AppException(ErrorCode.E300, HttpStatus.NOT_FOUND);
    }

    return ncr;
  }

  /** UPDATE chỉ khi NCR còn đúng ở `fromStatuses`: kiểm tra và ghi cùng một câu lệnh nên hai thao
   * tác đồng thời (duyệt vs từ chối, gửi duyệt vs sửa) không ghi đè nhau; bên thua nhận `E301`. */
  private async transitionStatus(
    tx: DbTransaction,
    ncrId: string,
    fromStatuses: readonly NcrStatus[],
    toStatus: NcrStatus,
    stampFields: Partial<typeof ncrs.$inferInsert> = {},
  ): Promise<void> {
    const transitionedNcrs = await tx
      .update(ncrs)
      .set({ ...stampFields, status: toStatus })
      .where(and(eq(ncrs.id, ncrId), inArray(ncrs.status, [...fromStatuses])))
      .returning({ id: ncrs.id });

    if (!transitionedNcrs.length) {
      throw new AppException(ErrorCode.E301, HttpStatus.CONFLICT);
    }
  }

  private ensureStatus(ncr: NcrSelect, statuses: NcrStatus[]): void {
    if (!statuses.includes(ncr.status)) {
      throw new AppException(ErrorCode.E301, HttpStatus.CONFLICT);
    }
  }

  private async log(
    tx: DbTransaction,
    ncrId: string,
    action: NcrLogAction,
    content: string,
    userId: string,
  ): Promise<void> {
    await tx
      .insert(ncrLogs)
      .values({ ncrId, action, content, performedBy: userId });
  }
}
