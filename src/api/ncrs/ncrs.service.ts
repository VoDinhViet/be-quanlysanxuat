import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { and, count, eq, gte, inArray, lt, notInArray, sum } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';
import { randomUUID } from 'node:crypto';

import { roundDecimal } from '../../common/utils/decimal.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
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
  productionJobs,
  ProductionOrderLogAction,
  productionOrderLogs,
  ProductionOrderNcrAction,
  productionOrders,
  ProductionOrderSourceType,
  ProductionOrderStatus,
  QualityInspectionStatus,
  QualityInspectionType,
  qualityInspections,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { UpdateDocumentFilesReqDto } from '../files/dto/update-document-files.req.dto.js';
import { FilesService } from '../files/files.service.js';
import { generateOqcCode, getJobFinalOperation } from '../oqc/oqc.query.js';
import { buildJobPlan } from '../production-jobs/production-job-snapshot.query.js';
import { ProductionJobsService } from '../production-jobs/production-jobs.service.js';
import { CreateNcrProductionOrderReqDto } from './dto/create-ncr-production-order.req.dto.js';
import { CreateNcrReqDto } from './dto/create-ncr.req.dto.js';
import { GetNcrsReqDto } from './dto/get-ncrs.req.dto.js';
import { NcrDetailResDto } from './dto/ncr-detail.res.dto.js';
import { NcrOperationResDto } from './dto/ncr-operation.res.dto.js';
import { NcrSummaryResDto } from './dto/ncr-summary.res.dto.js';
import { NcrResDto } from './dto/ncr.res.dto.js';
import { RejectNcrReqDto } from './dto/reject-ncr.req.dto.js';
import { RequestNcrOqcReqDto } from './dto/request-ncr-oqc.req.dto.js';
import { SaveNcrCostLinesReqDto } from './dto/save-ncr-cost-lines.req.dto.js';
import { UpdateNcrReqDto } from './dto/update-ncr.req.dto.js';
import { getNcrRequestedReinspectionQty, getNcrTrace } from './ncrs.query.js';
import { generateNcrCode } from './ncrs.write.js';

const ncrListRelations = {
  item: true,
  customer: true,
  order: true,
  productionJob: true,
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

  async getNcrs(reqDto: GetNcrsReqDto): Promise<OffsetPaginatedDto<NcrResDto>> {
    const [pagedNcrs, [{ total }]] = await Promise.all([
      this.db.query.ncrs.findMany({
        where: {
          RAW: (table) => this.buildNcrFilters(reqDto, table) ?? EmptyFilter,
        },
        with: ncrListRelations,
        orderBy: { createdAt: 'desc' },
        limit: reqDto.limit,
        offset: reqDto.offset,
      }),
      this.db
        .select({ total: count() })
        .from(ncrs)
        .where(this.buildNcrFilters(reqDto, ncrs)),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(NcrResDto, pagedNcrs, { excludeExtraneousValues: true }),
      new OffsetPaginationDto(total, reqDto),
    );
  }

  async getNcrSummary(reqDto: GetNcrsReqDto): Promise<NcrSummaryResDto> {
    const [summary] = await this.db
      .select({
        count: count(),
        totalNgQty: sum(ncrs.ngQty).mapWith(Number),
      })
      .from(ncrs)
      .where(this.buildNcrFilters(reqDto, ncrs));

    return plainToInstance(
      NcrSummaryResDto,
      // `sum()` trên tập rỗng trả `null`.
      { ...summary, totalNgQty: summary.totalNgQty ?? 0 },
      { excludeExtraneousValues: true },
    );
  }

  /** Bộ lọc chung của danh sách và dòng tổng, để hai nơi không lệch nhau. `table` là bảng `ncrs`
   * hoặc alias của nó trong RQB. */
  private buildNcrFilters(reqDto: GetNcrsReqDto, table: typeof ncrs) {
    return and(
      reqDto.q
        ? unaccentILike(table.code, containsPattern(reqDto.q))
        : undefined,
      reqDto.status ? eq(table.status, reqDto.status) : undefined,
      reqDto.type ? eq(table.type, reqDto.type) : undefined,
      reqDto.departmentId
        ? eq(table.departmentId, reqDto.departmentId)
        : undefined,
      reqDto.customerId ? eq(table.customerId, reqDto.customerId) : undefined,
      reqDto.productionJobId
        ? eq(table.productionJobId, reqDto.productionJobId)
        : undefined,
      // NCR không lưu LSX: đi qua Job.
      reqDto.productionOrderId
        ? inArray(
            table.productionJobId,
            this.db
              .select({ id: productionJobs.id })
              .from(productionJobs)
              .where(
                eq(productionJobs.productionOrderId, reqDto.productionOrderId),
              ),
          )
        : undefined,
      reqDto.createdStartDate
        ? gte(table.createdAt, startOfVnDay(reqDto.createdStartDate))
        : undefined,
      reqDto.createdEndDate
        ? lt(table.createdAt, exclusiveEndOfDay(reqDto.createdEndDate))
        : undefined,
    );
  }

  async getNcr(ncrId: string): Promise<NcrDetailResDto> {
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

    return plainToInstance(
      NcrDetailResDto,
      {
        ...ncr,
        files: ncr.files.map((ncrFile) => ncrFile.file),
        totalCost,
        ...trace,
      },
      { excludeExtraneousValues: true },
    );
  }

  /** Công đoạn của sản phẩm (routing + BOM) để chọn công đoạn sửa chữa — suy từ kế hoạch Job giả
   * định, không ghi gì. */
  async getNcrOperations(ncrId: string): Promise<NcrOperationResDto[]> {
    const ncr = await this.ensureNcrExists(ncrId);
    const plan = await buildJobPlan(this.db, {
      id: randomUUID(),
      itemId: ncr.itemId,
      quantity: 1,
    });

    const operationById = new Map(
      plan.operations.map((operation) => [operation.operationId, operation]),
    );

    return plainToInstance(NcrOperationResDto, [...operationById.values()], {
      excludeExtraneousValues: true,
    });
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

  private async ensureItemExists(itemId: string): Promise<void> {
    const item = await this.db.query.items.findFirst({
      columns: { id: true },
      where: { id: itemId, deletedAt: { isNull: true } },
    });

    if (!item) {
      throw new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND);
    }
  }

  async createNcr(reqDto: CreateNcrReqDto, userId: string): Promise<void> {
    if (reqDto.type === NcrType.CUSTOMER) {
      if (!reqDto.customerId) {
        throw new AppException(ErrorCode.E304, HttpStatus.BAD_REQUEST);
      }
      if (!reqDto.departmentId) {
        throw new AppException(ErrorCode.E302, HttpStatus.BAD_REQUEST);
      }
    }

    await this.ensureItemExists(reqDto.itemId);

    await this.db.transaction(async (tx) => {
      const code = await generateNcrCode(tx, new Date());
      const [ncr] = await tx
        .insert(ncrs)
        .values({
          code,
          type: reqDto.type,
          originType: NcrOriginType.MANUAL,
          itemId: reqDto.itemId,
          customerId: reqDto.customerId,
          orderId: reqDto.orderId,
          productionJobId: reqDto.productionJobId,
          departmentId: reqDto.departmentId,
          ngQty: reqDto.ngQty ?? 0,
          defectDescription: reqDto.defectDescription,
          createdBy: userId,
        })
        .returning({ id: ncrs.id });

      await this.log(tx, ncr.id, NcrLogAction.CREATED, 'Tạo NCR', userId);
    });
  }

  async updateNcr(
    ncrId: string,
    reqDto: UpdateNcrReqDto,
    userId: string,
  ): Promise<void> {
    const ncr = await this.ensureNcrExists(ncrId);
    this.ensureStatus(ncr, [NcrStatus.OPEN, NcrStatus.REJECTED]);

    // `ngQty` của NCR sinh từ OQC là SL NG đã sàng lọc — không sửa tay. Form gửi lại giá trị cũ thì
    // bỏ qua, chỉ chặn khi đổi.
    const isManual = ncr.originType === NcrOriginType.MANUAL;
    if (!isManual && reqDto.ngQty !== undefined && reqDto.ngQty !== ncr.ngQty) {
      throw new AppException(ErrorCode.E349, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    const ngQty = isManual ? (reqDto.ngQty ?? ncr.ngQty) : ncr.ngQty;
    const reworkQty = reqDto.reworkQty ?? ncr.reworkQty;
    const remakeQty = reqDto.remakeQty ?? ncr.remakeQty;
    if (reworkQty + remakeQty > ngQty) {
      throw new AppException(ErrorCode.E303, HttpStatus.BAD_REQUEST);
    }

    if (reqDto.reworkOperationIds?.length) {
      await this.ensureReworkOperationsBelongToItem(
        ncrId,
        reqDto.reworkOperationIds,
      );
    }

    await this.db.transaction(async (tx) => {
      const updatedNcrs = await tx
        .update(ncrs)
        .set({
          ngQty,
          reworkQty,
          remakeQty,
          defectDescription: reqDto.defectDescription,
          rootCause: reqDto.rootCause,
          correctiveAction: reqDto.correctiveAction,
          preventiveAction: reqDto.preventiveAction,
          departmentId: reqDto.departmentId,
          reworkOperationIds: reqDto.reworkOperationIds,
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
    });
  }

  /** Khoá dòng NCR để việc đóng phiếu không chen được vào giữa lúc kiểm trạng thái và lúc ghi. */
  async updateNcrFiles(
    ncrId: string,
    reqDto: UpdateDocumentFilesReqDto,
  ): Promise<void> {
    const fileIds = [...new Set(reqDto.fileIds)];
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
      await this.transitionStatus(
        tx,
        ncrId,
        [NcrStatus.PENDING_APPROVAL],
        NcrStatus.APPROVED,
        { approvedBy: userId, approvedAt: new Date() },
      );

      await this.log(tx, ncrId, NcrLogAction.APPROVED, 'Duyệt NCR', userId);
    });
  }

  async rejectNcr(
    ncrId: string,
    reqDto: RejectNcrReqDto,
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
        { rejectionReason: reqDto.reason },
      );

      await this.log(
        tx,
        ncrId,
        NcrLogAction.REJECTED,
        `Không duyệt: ${reqDto.reason}`,
        userId,
      );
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
   * chữa → Job không cấp vật tư, chỉ chạy công đoạn đã chọn; làm mới → Job như LSX thường. */
  async createProductionOrder(
    ncrId: string,
    reqDto: CreateNcrProductionOrderReqDto,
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

    const isRework = reqDto.action === ProductionOrderNcrAction.REWORK;
    const quantity = isRework ? ncr.reworkQty : ncr.remakeQty;
    if (quantity <= 0) {
      throw new AppException(ErrorCode.E307, HttpStatus.BAD_REQUEST);
    }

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
            eq(productionOrders.ncrAction, reqDto.action),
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
          ncrAction: reqDto.action,
          status: ProductionOrderStatus.APPROVED,
          approvedBy: userId,
          approvedAt: new Date(),
          createdBy: userId,
        })
        .returning({ id: productionOrders.id });

      await this.productionJobsService.createJobs(
        tx,
        { id: productionOrder.id, code },
        new Map([[ncr.itemId, quantity]]),
        userId,
        isRework ? { operationIds: ncr.reworkOperationIds } : undefined,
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
    reqDto: RequestNcrOqcReqDto,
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
      const quantity = reqDto.quantity ?? remainingQty;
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
  async saveCostLines(
    ncrId: string,
    reqDto: SaveNcrCostLinesReqDto,
  ): Promise<void> {
    await this.ensureNcrExists(ncrId);

    await this.db.transaction(async (tx) => {
      await tx.delete(ncrCostLines).where(eq(ncrCostLines.ncrId, ncrId));

      if (!reqDto.lines.length) {
        return;
      }
      await tx.insert(ncrCostLines).values(
        reqDto.lines.map((line, index) => ({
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
