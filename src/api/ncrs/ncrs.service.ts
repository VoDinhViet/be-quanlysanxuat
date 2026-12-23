import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  ne,
  and,
  count,
  eq,
  gte,
  inArray,
  lt,
  notInArray,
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
  productionJobOperations,
  OperationQuantitySource,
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
import { generateOqcCode, getJobLastStep } from '../oqc/oqc.query.js';
import {
  buildJobPlan,
  type RemakeSnapshotOptions,
} from '../production-jobs/production-job-snapshot.query.js';
import { ncrCoveredNgQuantity } from '../production-jobs/production-jobs.query.js';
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
import { syncJobStatus } from '../production-jobs/production-job-status.js';
import { recordOperationQuantity } from '../production-jobs/production-job-operation-quantity.js';

const ncrListRelations = {
  item: true,
  partner: true,
  order: true,
  productionJob: true,
  productionJobOperation: true,
  department: true,
  approverBy: true,
} as const;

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

  async getNcrOperations(ncrId: string): Promise<NcrOperationRes[]> {
    const ncr = await this.ensureNcrExists(ncrId);
    const plan = await buildJobPlan(this.db, {
      id: randomUUID(),
      itemId: ncr.itemId,
      quantity: 1,
    });

    const operationById = new Map(
      plan.operations.map((operation) => [operation.operationId, operation]),
    );

    return z.array(ncrOperationResSchema).parse([...operationById.values()]);
  }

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

  private async getRemakeSnapshotOptions(
    ncr: NcrSelect,
  ): Promise<RemakeSnapshotOptions> {
    const ngOperation = await this.db.query.productionJobOperations.findFirst({
      columns: { productOperationId: true, productionJobId: true },
      where: { id: ncr.productionJobOperationId! },
    });
    if (!ngOperation?.productOperationId) {
      throw new AppException(ErrorCode.E382, HttpStatus.BAD_REQUEST);
    }

    const options = { ngProductOperationId: ngOperation.productOperationId };
    const plan = await buildJobPlan(
      this.db,
      { id: randomUUID(), itemId: ncr.itemId, quantity: 1 },
      options,
    );
    const finishedGoodNode = plan.bomItems.find(
      (bomItem) => bomItem.itemType === ProductionJobBomItemType.FG,
    );
    const lastSteps = plan.operations.filter(
      (operation) => operation.productionJobBomItemId === finishedGoodNode?.id,
    );
    if (lastSteps.at(-1)?.type === OperationType.OUTSOURCE) {
      throw new AppException(ErrorCode.E382, HttpStatus.BAD_REQUEST);
    }
    const partnerSupply = await this.db.query.productionJobBomItems.findFirst({
      columns: { id: true },
      where: {
        productionJobId: ngOperation.productionJobId,
        suppliedBy: SuppliedByParty.PARTNER,
        itemId: { in: plan.bomItems.map((bomItem) => bomItem.itemId!) },
      },
    });
    if (partnerSupply) {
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
        await syncJobStatus(tx, operationOrigin.productionJobId, userId);
      }
    });
  }

  private async getOperationOrigin(tx: DbTransaction, body: CreateNcrReq) {
    await this.lockJobOperation(tx, body.productionJobOperationId!);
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
    const raisableStatuses: ProductionJobStatus[] = [
      ProductionJobStatus.IN_PROGRESS,
      ProductionJobStatus.SUSPENDED,
    ];
    if (
      productionJob.productionOrder.ncrAction !== null ||
      !raisableStatuses.includes(productionJob.status)
    ) {
      throw new AppException(ErrorCode.E087, HttpStatus.CONFLICT);
    }

    const uncoveredQty = await this.getUncoveredNgQuantity(
      tx,
      operation.id,
      operation.rejectedQuantity,
    );
    const ngQty = body.ngQty ?? uncoveredQty;

    if (roundDecimal(ngQty) <= 0) {
      throw new AppException(ErrorCode.E399, HttpStatus.BAD_REQUEST);
    }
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

  private async lockJobOperation(
    tx: DbTransaction,
    jobOperationId: string,
  ): Promise<{ rejectedQuantity: number } | undefined> {
    const [jobOperation] = await tx
      .select({
        rejectedQuantity: productionJobOperations.rejectedQuantity,
      })
      .from(productionJobOperations)
      .where(eq(productionJobOperations.id, jobOperationId))
      .for('no key update');

    return jobOperation;
  }

  private async getUncoveredNgQuantity(
    tx: DbTransaction,
    jobOperationId: string,
    rejectedQuantity: number,
    ignoredNcrId?: string,
  ): Promise<number> {
    const [{ coveredQty }] = await tx
      .select({ coveredQty: sum(ncrCoveredNgQuantity).mapWith(Number) })
      .from(ncrs)
      .where(
        and(
          eq(ncrs.productionJobOperationId, jobOperationId),
          ignoredNcrId ? ne(ncrs.id, ignoredNcrId) : undefined,
        ),
      );

    return roundDecimal(Math.max(rejectedQuantity - (coveredQty ?? 0), 0));
  }

  private async ensureNgQuantityUncovered(
    tx: DbTransaction,
    jobOperationId: string,
    ncrId: string,
    ngQty: number,
  ): Promise<void> {
    const [storedNcr] = await tx
      .select({ ngQty: ncrs.ngQty })
      .from(ncrs)
      .where(eq(ncrs.id, ncrId))
      .for('update');
    if (!storedNcr || ngQty <= storedNcr.ngQty) {
      return;
    }

    const jobOperation = await this.lockJobOperation(tx, jobOperationId);
    const uncoveredQty = await this.getUncoveredNgQuantity(
      tx,
      jobOperationId,
      jobOperation?.rejectedQuantity ?? 0,
      ncrId,
    );

    if (ngQty > uncoveredQty) {
      throw new AppException(ErrorCode.E379, HttpStatus.BAD_REQUEST);
    }
  }

  async updateNcr(
    ncrId: string,
    body: UpdateNcrReq,
    userId: string,
  ): Promise<void> {
    const ncr = await this.ensureNcrExists(ncrId);
    this.ensureStatus(ncr, [NcrStatus.OPEN, NcrStatus.REJECTED]);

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
      if (ncr.productionJobOperationId) {
        await this.ensureNgQuantityUncovered(
          tx,
          ncr.productionJobOperationId,
          ncrId,
          ngQty,
        );
      }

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
        await this.acceptSpecially(tx, ncr, userId);
        await this.syncOperationJob(tx, ncr, userId);
      }
    });
  }

  private async acceptSpecially(
    tx: DbTransaction,
    ncr: NcrSelect,
    userId: string,
  ): Promise<void> {
    if (ncr.specialAcceptQty <= 0) {
      return;
    }

    await recordOperationQuantity(tx, {
      productionJobOperationId: ncr.productionJobOperationId!,
      completedQuantityDelta: ncr.specialAcceptQty,
      rejectedQuantityDelta: -ncr.specialAcceptQty,
      source: OperationQuantitySource.SPECIAL_ACCEPTANCE,
      ncrId: ncr.id,
      userId,
    });
  }

  private async syncOperationJob(
    tx: DbTransaction,
    ncr: NcrSelect,
    userId: string,
  ): Promise<void> {
    if (ncr.productionJobOperationId) {
      await syncJobStatus(tx, ncr.productionJobId!, userId);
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

  async completeWithoutProductionOrder(
    ncrId: string,
    userId: string,
  ): Promise<void> {
    const ncr = await this.ensureProcessableNcr(ncrId, [NcrStatus.APPROVED]);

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

      await this.syncOperationJob(tx, ncr, userId);
    });
  }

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

    const lastStep = await getJobLastStep(this.db, ncr.productionJobId);
    if (!lastStep?.operationId) {
      throw new AppException(ErrorCode.E213, HttpStatus.BAD_REQUEST);
    }
    const operationId = lastStep.operationId;

    await this.db.transaction(async (tx) => {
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
