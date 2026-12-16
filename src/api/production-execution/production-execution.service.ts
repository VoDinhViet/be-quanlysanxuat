import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import lodash from 'lodash';

import { roundDecimal } from '../../common/utils/decimal.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  files,
  items,
  operations,
  OperationType,
  orders,
  productionJobBomItems,
  ProductionJobBomItemType,
  productionJobOperationReportFiles,
  productionJobOperationReports,
  productionJobOperations,
  productionJobs,
  ProductionJobStatus,
  productionOrders,
} from '../../database/schemas/index.js';
import { vnToday } from '../../common/utils/time.js';
import { AppException } from '../../exceptions/app.exception.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { FilesService } from '../files/files.service.js';
import { OperationAccessService } from '../operations/operation-access.service.js';
import { ProductionJobsService } from '../production-jobs/production-jobs.service.js';
import { ProductionJobBomItemResDto } from '../production-jobs/dto/production-job-bom-operation.res.dto.js';
import { closeJobIfFinalAssemblyDone } from '../production-jobs/production-jobs.query.js';
import { CreateJobOperationReportReqDto } from './dto/create-job-operation-report.req.dto.js';
import { GetProductionExecutionJobsReqDto } from './dto/get-production-execution-jobs.req.dto.js';
import { GetProductionExecutionOperationsReqDto } from './dto/get-production-execution-operations.req.dto.js';
import { GetJobOperationReportsReqDto } from './dto/get-job-operation-reports.req.dto.js';
import { ProductionExecutionJobDetailResDto } from './dto/production-execution-job-detail.res.dto.js';
import { PageProductionExecutionJobResDto } from './dto/page-production-execution-job.res.dto.js';
import { ProductionExecutionOperationResDto } from './dto/production-execution-operation.res.dto.js';
import { ProductionExecutionReportResDto } from './dto/production-execution-report.res.dto.js';
import {
  JobOperationEvaluation,
  JobOperationProgress,
  ProductionExecutionOperationSort,
} from './production-execution.constant.js';
import { readyPartCondition } from './production-execution.query.js';

/**
 * Màn "Thực hiện sản xuất" (góc nhìn tổ sản xuất, đi từ công đoạn xuống): đọc snapshot của
 * `production-jobs`, header và cấu trúc công đoạn ủy quyền `ProductionJobsService` sau khi kiểm
 * phạm vi công đoạn (`OperationAccessService`).
 *
 * `createJobOperationReport` là đường duy nhất ghi tiến độ tay; công đoạn `OUTSOURCE` do OS-IN
 * ghi. Xem `docs/CODEMAPS/production.md`.
 */
@Injectable()
export class ProductionExecutionService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly filesService: FilesService,
    private readonly operationAccess: OperationAccessService,
    private readonly productionJobsService: ProductionJobsService,
  ) {}

  /**
   * Một dòng mỗi công đoạn (`operations`) có ít nhất 1 Job khớp từ khóa, khách hàng và khoảng ngày,
   * nhóm theo `operations.id`. Không lọc theo trạng thái: thẻ là tổng quan, lọc thì thẻ đang chọn
   * có thể biến mất.
   * `type` trả về là giá trị danh mục (`operations.type`, chỉ là gợi ý mặc định) nên có thể khác
   * `type` thật của từng dòng `production_job_operations` đã chọn lúc gắn vào BOM/routing.
   */
  async getOperations(
    reqDto: GetProductionExecutionOperationsReqDto,
    payload: JwtPayloadType,
  ): Promise<ProductionExecutionOperationResDto[]> {
    const allowedOperationIds =
      await this.operationAccess.getAllowedOperationIds(payload);
    if (allowedOperationIds?.length === 0) {
      return [];
    }

    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
    const today = vnToday().toISOString().slice(0, 10);

    // Trạng thái công đoạn tính theo từng cặp Job × công đoạn (gộp qua mọi Part), cùng luật với
    // `operationStatus` ở `getJobs` — để số trên thẻ khớp đúng badge "Trạng thái" của từng dòng.
    const isDoneExpr = sql`count(*) filter (where ${productionJobOperations.completedDate} is not null) = count(*)`;
    const jobOperationStatus = this.db
      .select({
        operationId: productionJobOperations.operationId,
        progress: sql<JobOperationProgress>`
          case
            when ${isDoneExpr} then ${JobOperationProgress.DONE}
            when max(${productionJobOperations.dueDate}) < ${today}::date then ${JobOperationProgress.OVERDUE}
            when coalesce(sum(${productionJobOperations.completedQuantity}), 0) > 0 or ${productionJobs.status} = ${ProductionJobStatus.IN_PROGRESS} then ${JobOperationProgress.NOT_DONE}
            else ${JobOperationProgress.NOT_STARTED}
          end
        `.as('progress'),
      })
      .from(productionJobOperations)
      .innerJoin(
        productionJobs,
        eq(productionJobs.id, productionJobOperations.productionJobId),
      )
      .innerJoin(
        productionOrders,
        eq(productionOrders.id, productionJobs.productionOrderId),
      )
      .innerJoin(orders, eq(orders.id, productionOrders.orderId))
      .innerJoin(items, eq(items.id, productionJobs.itemId))
      .where(
        and(
          allowedOperationIds
            ? inArray(productionJobOperations.operationId, allowedOperationIds)
            : undefined,
          reqDto.customerId
            ? eq(orders.customerId, reqDto.customerId)
            : undefined,
          reqDto.startDate ? gte(orders.dueDate, reqDto.startDate) : undefined,
          reqDto.endDate ? lte(orders.dueDate, reqDto.endDate) : undefined,
          keyword
            ? or(
                unaccentILike(productionJobs.code, keyword),
                unaccentILike(orders.code, keyword),
                unaccentILike(items.code, keyword),
                unaccentILike(productionJobs.itemRevision, keyword),
                unaccentILike(items.name, keyword),
              )
            : undefined,
        ),
      )
      .groupBy(
        productionJobOperations.operationId,
        productionJobs.id,
        productionJobs.status,
      )
      .as('job_operation_status');

    const countJobs = (status: JobOperationProgress) =>
      sql<number>`count(*) filter (where ${jobOperationStatus.progress} = ${status})`.mapWith(
        Number,
      );

    const remainingJobCountExpr =
      sql<number>`count(*) filter (where ${jobOperationStatus.progress} <> ${JobOperationProgress.DONE})`.mapWith(
        Number,
      );

    const operationTiles = await this.db
      .select({
        operationId: operations.id,
        code: operations.code,
        name: operations.name,
        type: operations.type,
        remainingJobCount: remainingJobCountExpr,
        notDoneJobCount: countJobs(JobOperationProgress.NOT_DONE),
        overdueJobCount: countJobs(JobOperationProgress.OVERDUE),
      })
      .from(operations)
      .innerJoin(
        jobOperationStatus,
        eq(jobOperationStatus.operationId, operations.id),
      )
      .groupBy(operations.id)
      .orderBy(
        ...(reqDto.sort === ProductionExecutionOperationSort.NAME
          ? [asc(operations.name), asc(operations.code)]
          : reqDto.sort === ProductionExecutionOperationSort.REMAINING_JOB_COUNT
            ? [desc(remainingJobCountExpr), asc(operations.code)]
            : [asc(operations.code)]),
      );

    const waitingPartCountByOperationId =
      await this.getWaitingPartCountByOperationId(allowedOperationIds);

    const waitingTiles = operationTiles.map((operationTile) => ({
      ...operationTile,
      waitingPartCount:
        waitingPartCountByOperationId.get(operationTile.operationId) ?? 0,
    }));
    const busiestTile = lodash.maxBy(waitingTiles, 'waitingPartCount');

    return plainToInstance(
      ProductionExecutionOperationResDto,
      waitingTiles.map((waitingTile) => ({
        ...waitingTile,
        isBusiest:
          waitingTile === busiestTile && waitingTile.waitingPartCount > 0,
      })),
      { excludeExtraneousValues: true },
    );
  }

  /**
   * Số công đoạn của Part đã sẵn sàng làm ở từng công đoạn (luật ở `readyPartCondition`).
   *
   * Rules:
   * - Không lọc theo từ khóa, khách hàng hay ngày như `getOperations`: số này là việc đang chờ của
   *   công đoạn, giống số trên menu.
   */
  async getWaitingPartCountByOperationId(
    allowedOperationIds: string[] | null,
  ): Promise<Map<string, number>> {
    if (allowedOperationIds?.length === 0) {
      return new Map();
    }

    const waitingParts = await this.db
      .select({
        operationId: productionJobOperations.operationId,
        waitingPartCount: count(),
      })
      .from(productionJobOperations)
      .innerJoin(
        productionJobs,
        eq(productionJobs.id, productionJobOperations.productionJobId),
      )
      .where(
        and(
          readyPartCondition(),
          allowedOperationIds
            ? inArray(productionJobOperations.operationId, allowedOperationIds)
            : isNotNull(productionJobOperations.operationId),
        ),
      )
      .groupBy(productionJobOperations.operationId);

    return new Map(
      waitingParts.flatMap(({ operationId, waitingPartCount }) =>
        operationId ? [[operationId, waitingPartCount] as const] : [],
      ),
    );
  }

  /**
   * `.select()` thủ công vì `q`/`orderBy` chạm bảng join (cùng khuôn `getProductionJobs`). Gộp theo
   * Job trên các dòng `production_job_operations` khớp `operationId`: hạn hoàn thành là
   * `MAX(due_date)` qua mọi Part, từ đó suy ra `operationStatus` và `operationEvaluation`.
   */
  async getJobs(
    reqDto: GetProductionExecutionJobsReqDto,
    payload: JwtPayloadType,
  ): Promise<OffsetPaginatedDto<PageProductionExecutionJobResDto>> {
    // Một công đoạn cụ thể: kiểm quyền vào đúng công đoạn đó. Không truyền = "Tất cả công đoạn" —
    // giới hạn trong các công đoạn người dùng được phép (null = không giới hạn, [] = không
    // được vào công đoạn nào), mỗi dòng là một cặp Job × công đoạn.
    let allowedOperationIds: string[] | null = null;
    if (reqDto.operationId) {
      await this.operationAccess.assertCanAccess(payload, reqDto.operationId);
    } else {
      allowedOperationIds =
        await this.operationAccess.getAllowedOperationIds(payload);
      if (allowedOperationIds?.length === 0) {
        return new OffsetPaginatedDto([], new OffsetPaginationDto(0, reqDto));
      }
    }

    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
    const where = and(
      reqDto.operationId
        ? eq(productionJobOperations.operationId, reqDto.operationId)
        : allowedOperationIds
          ? inArray(productionJobOperations.operationId, allowedOperationIds)
          : undefined,
      reqDto.customerId ? eq(orders.customerId, reqDto.customerId) : undefined,
      reqDto.startDate ? gte(orders.dueDate, reqDto.startDate) : undefined,
      reqDto.endDate ? lte(orders.dueDate, reqDto.endDate) : undefined,
      keyword
        ? or(
            unaccentILike(productionJobs.code, keyword),
            unaccentILike(orders.code, keyword),
            unaccentILike(orders.buyerPoNo, keyword),
            unaccentILike(items.code, keyword),
            unaccentILike(productionJobs.itemRevision, keyword),
            unaccentILike(items.name, keyword),
          )
        : undefined,
    );

    const today = vnToday().toISOString().slice(0, 10);
    const completedQuantitySumExpr = sql`coalesce(sum(${productionJobOperations.completedQuantity}), 0)`;
    // Hạn / ngày xong của Job = muộn nhất qua các Part: công đoạn chỉ xong khi Part cuối xong.
    const operationDueDateExpr = sql<Date | null>`max(${productionJobOperations.dueDate})`;
    const operationCompletedDateExpr = sql`max(${productionJobOperations.completedDate})`;
    const isDoneExpr = sql`count(*) filter (where ${productionJobOperations.completedDate} is not null) = count(*)`;
    const operationStatusExpr = sql<JobOperationProgress>`
      case
        when ${isDoneExpr} then ${JobOperationProgress.DONE}
        when ${operationDueDateExpr} < ${today}::date then ${JobOperationProgress.OVERDUE}
        when ${completedQuantitySumExpr} > 0 or ${productionJobs.status} = ${ProductionJobStatus.IN_PROGRESS} then ${JobOperationProgress.NOT_DONE}
        else ${JobOperationProgress.NOT_STARTED}
      end
    `;
    const operationEvaluationExpr = sql<JobOperationEvaluation | null>`
      case
        when not ${isDoneExpr} or ${operationDueDateExpr} is null then null
        when ${operationCompletedDateExpr} <= ${operationDueDateExpr} then ${JobOperationEvaluation.ON_TIME}
        else ${JobOperationEvaluation.LATE}
      end
    `;
    const waitingPartCountExpr = sql<number>`(count(*) filter (where ${readyPartCondition()}))::int`;
    // `operationStatus` và số Part sẵn sàng là giá trị gộp nên chỉ lọc được bằng HAVING, không đặt
    // trong `where`.
    const groupFilter = and(
      reqDto.operationStatus
        ? sql`${operationStatusExpr} = ${reqDto.operationStatus}`
        : undefined,
      reqDto.ready ? sql`${waitingPartCountExpr} > 0` : undefined,
    );
    // Đếm trên subquery vì tổng phải tính sau HAVING; `count(distinct ...)` không làm được.
    const matchingJobOperations = this.db
      .select({ jobId: productionJobs.id })
      .from(productionJobs)
      .innerJoin(
        productionOrders,
        eq(productionOrders.id, productionJobs.productionOrderId),
      )
      .innerJoin(orders, eq(orders.id, productionOrders.orderId))
      .innerJoin(items, eq(items.id, productionJobs.itemId))
      .innerJoin(
        productionJobOperations,
        eq(productionJobOperations.productionJobId, productionJobs.id),
      )
      .innerJoin(
        operations,
        eq(operations.id, productionJobOperations.operationId),
      )
      .where(where)
      .groupBy(productionJobs.id, operations.id)
      .having(groupFilter)
      .as('matching_job_operations');

    const [jobOperations, [{ total }]] = await Promise.all([
      this.db
        .select({
          jobId: productionJobs.id,
          jobCode: productionJobs.code,
          operationId: operations.id,
          operationCode: operations.code,
          operationName: operations.name,
          orderCode: orders.code,
          buyerPoNo: orders.buyerPoNo,
          ncrAction: productionOrders.ncrAction,
          item: {
            ...getTableColumns(items),
            revision: productionJobs.itemRevision,
          },
          revision: productionJobs.itemRevision,
          imageFile: getTableColumns(files),
          quantity: productionJobs.quantity,
          orderDate: orders.orderDate,
          dueDate: orders.dueDate,
          jobStatus: productionJobs.status,
          operationDueDate: operationDueDateExpr,
          operationStatus: operationStatusExpr,
          operationEvaluation: operationEvaluationExpr,
          waitingPartCount: waitingPartCountExpr,
        })
        .from(productionJobs)
        .innerJoin(
          productionOrders,
          eq(productionOrders.id, productionJobs.productionOrderId),
        )
        .innerJoin(orders, eq(orders.id, productionOrders.orderId))
        .innerJoin(items, eq(items.id, productionJobs.itemId))
        .leftJoin(files, eq(files.id, items.imageFileId))
        .innerJoin(
          productionJobOperations,
          eq(productionJobOperations.productionJobId, productionJobs.id),
        )
        .innerJoin(
          operations,
          eq(operations.id, productionJobOperations.operationId),
        )
        .where(where)
        .groupBy(
          productionJobs.id,
          operations.id,
          orders.id,
          productionOrders.id,
          items.id,
          files.id,
        )
        .having(groupFilter)
        .orderBy(
          // Job mới (mã lớn) lên trước; cùng mã thì hạn hoàn thành gần nhất trước, chưa đặt hạn
          // xuống cuối. Mã Job cố định độ rộng (YY-NNNNN-NNN) nên so chuỗi giảm dần = mới nhất.
          desc(productionJobs.code),
          sql`${operationDueDateExpr} asc nulls last`,
          asc(operations.code),
        )
        .limit(reqDto.limit)
        .offset(reqDto.offset),
      this.db.select({ total: count() }).from(matchingJobOperations),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(PageProductionExecutionJobResDto, jobOperations, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, reqDto),
    );
  }

  /** Header của Job cho màn "Thực hiện sản xuất" — chỉ khi Job có công đoạn `operationId` và người
   * dùng được phép làm việc ở công đoạn đó. */
  async getJob(
    productionJobId: string,
    operationId: string,
    payload: JwtPayloadType,
  ): Promise<ProductionExecutionJobDetailResDto> {
    await this.operationAccess.assertCanAccess(payload, operationId);
    await this.ensureJobHasOperation(productionJobId, operationId);

    const detail =
      await this.productionJobsService.getProductionJobRecord(productionJobId);
    const [item] = await this.db
      .select({ imageFile: getTableColumns(files) })
      .from(items)
      .leftJoin(files, eq(files.id, items.imageFileId))
      .where(eq(items.id, detail.itemId))
      .limit(1);

    return plainToInstance(
      ProductionExecutionJobDetailResDto,
      { ...detail, imageFile: item?.imageFile?.id ? item.imageFile : null },
      { excludeExtraneousValues: true },
    );
  }

  async getJobOperations(
    productionJobId: string,
    operationId: string,
    payload: JwtPayloadType,
  ): Promise<ProductionJobBomItemResDto[]> {
    await this.operationAccess.assertCanAccess(payload, operationId);
    await this.ensureJobHasOperation(productionJobId, operationId);

    return this.productionJobsService.getProductionJobOperations(
      productionJobId,
      operationId,
    );
  }

  private async ensureJobHasOperation(
    productionJobId: string,
    operationId: string,
  ): Promise<void> {
    const [existing] = await this.db
      .select({ id: productionJobOperations.id })
      .from(productionJobOperations)
      .where(
        and(
          eq(productionJobOperations.productionJobId, productionJobId),
          eq(productionJobOperations.operationId, operationId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new AppException(ErrorCode.E091, HttpStatus.NOT_FOUND);
    }
  }

  async getJobOperationReports(
    productionJobId: string,
    reqDto: GetJobOperationReportsReqDto,
    payload: JwtPayloadType,
  ): Promise<OffsetPaginatedDto<ProductionExecutionReportResDto>> {
    const allowedOperationIds =
      await this.operationAccess.getAllowedOperationIds(payload);
    if (reqDto.operationId) {
      this.operationAccess.assertOperationAllowed(
        allowedOperationIds,
        reqDto.operationId,
      );
    }

    const where = and(
      eq(productionJobOperations.productionJobId, productionJobId),
      allowedOperationIds
        ? inArray(productionJobOperations.operationId, allowedOperationIds)
        : undefined,
      reqDto.jobOperationId
        ? eq(productionJobOperations.id, reqDto.jobOperationId)
        : undefined,
      reqDto.operationId
        ? eq(productionJobOperations.operationId, reqDto.operationId)
        : undefined,
      reqDto.bomItemId
        ? eq(productionJobOperations.productionJobBomItemId, reqDto.bomItemId)
        : undefined,
    );

    const reportFiltersOf = (table: typeof productionJobOperationReports) =>
      inArray(
        table.productionJobOperationId,
        this.db
          .select({ id: productionJobOperations.id })
          .from(productionJobOperations)
          .where(where),
      );

    const [reports, [{ total }]] = await Promise.all([
      this.db.query.productionJobOperationReports.findMany({
        where: { RAW: (table) => reportFiltersOf(table) },
        with: {
          creatorBy: { columns: { id: true, code: true, fullName: true } },
          files: { with: { file: true } },
          productionJobOperation: { with: { bomItem: true } },
        },
        orderBy: { createdAt: 'desc' },
        limit: reqDto.limit,
        offset: reqDto.offset,
      }),
      this.db
        .select({ total: count() })
        .from(productionJobOperationReports)
        .where(reportFiltersOf(productionJobOperationReports)),
    ]);

    const reportDtos = reports.map((report) =>
      plainToInstance(
        ProductionExecutionReportResDto,
        {
          ...report,
          operation: report.productionJobOperation,
          bomItem: report.productionJobOperation.bomItem,
          creator: report.creatorBy,
          files: report.files.map(({ file }) => file),
        },
        { excludeExtraneousValues: true },
      ),
    );

    return new OffsetPaginatedDto(
      reportDtos,
      new OffsetPaginationDto(total, reqDto),
    );
  }

  /** Báo cáo sản lượng cộng dồn (không ghi đè). Xem `docs/CODEMAPS/production.md`. */
  async createJobOperationReport(
    jobOperationId: string,
    reqDto: CreateJobOperationReportReqDto,
    payload: JwtPayloadType,
  ): Promise<void> {
    const operation = await this.db.query.productionJobOperations.findFirst({
      where: { id: jobOperationId },
      with: { bomItem: true, productionJob: true },
    });

    if (!operation) {
      throw new AppException(ErrorCode.E091, HttpStatus.NOT_FOUND);
    }

    await this.operationAccess.assertCanAccess(payload, operation.operationId);

    // `completedQuantity`/`completedDate` của công đoạn OUTSOURCE chỉ do OS-IN ghi
    // (`recomputeOutsourcedOperationProgress`) — không cho báo cáo tay.
    if (operation.type === OperationType.OUTSOURCE) {
      throw new AppException(ErrorCode.E260, HttpStatus.CONFLICT);
    }

    if (operation.productionJob.status !== ProductionJobStatus.IN_PROGRESS) {
      throw new AppException(ErrorCode.E087, HttpStatus.CONFLICT);
    }

    const rejectedQuantityDelta = reqDto.rejectedQuantityDelta ?? 0;

    if (reqDto.completedQuantityDelta === 0 && rejectedQuantityDelta === 0) {
      throw new AppException(ErrorCode.E346, HttpStatus.BAD_REQUEST);
    }

    // Bước Lắp ráp (node `itemType = 'FG'`) chỉ mở khi mọi Part khác của Job đã báo hoàn thành đủ
    // (`E210`).
    if (operation.bomItem.itemType === ProductionJobBomItemType.FG) {
      const pendingCount = await this.countPendingOperations(
        this.db,
        operation.productionJobId,
        false,
      );

      if (pendingCount > 0) {
        throw new AppException(ErrorCode.E210, HttpStatus.BAD_REQUEST);
      }
    }

    if (reqDto.imageFileIds?.length) {
      await this.filesService.linkFiles(reqDto.imageFileIds);
    }

    const plannedQuantity = operation.bomItem.plannedQuantity;

    await this.db.transaction(async (tx) => {
      const lockedOperation = await this.getProductionJobOperationForUpdate(
        tx,
        jobOperationId,
      );

      const newCompletedQuantity =
        lockedOperation.completedQuantity + reqDto.completedQuantityDelta;
      const newRejectedQuantity =
        lockedOperation.rejectedQuantity + rejectedQuantityDelta;

      // Chỉ trần SL đạt: SL NG cộng dồn không bị giới hạn bởi `plannedQuantity`, để công đoạn đã có
      // NG vẫn báo bù được cho đến khi SL đạt chạm đủ kế hoạch.
      const roundedNewCompleted = roundDecimal(newCompletedQuantity);
      const roundedPlanned = roundDecimal(plannedQuantity);

      if (roundedNewCompleted > roundedPlanned) {
        throw new AppException(
          ErrorCode.E256,
          HttpStatus.BAD_REQUEST,
          'SL hoàn thành không được vượt quá SL kế hoạch.',
        );
      }

      const [report] = await tx
        .insert(productionJobOperationReports)
        .values({
          productionJobOperationId: jobOperationId,
          completedQuantityDelta: reqDto.completedQuantityDelta,
          rejectedQuantityDelta,
          completedDate: vnToday(),
          note: reqDto.note,
          createdBy: payload.userId,
        })
        .returning({ id: productionJobOperationReports.id });

      if (reqDto.imageFileIds?.length) {
        await tx.insert(productionJobOperationReportFiles).values(
          reqDto.imageFileIds.map((fileId) => ({
            reportId: report.id,
            fileId,
          })),
        );
      }

      await tx
        .update(productionJobOperations)
        .set({
          completedQuantity: newCompletedQuantity,
          rejectedQuantity: newRejectedQuantity,
          lastReportedAt: new Date(),
          // Giữ ngày hoàn thành đầu tiên: báo thêm NG sau khi đã đủ SL đạt không được dời ngày, vì
          // `operationEvaluation` (đúng/trễ hạn) tính theo ngày này.
          completedDate:
            roundedNewCompleted >= roundedPlanned
              ? (lockedOperation.completedDate ?? vnToday())
              : null,
        })
        .where(eq(productionJobOperations.id, jobOperationId));

      // Node FG có thể có nhiều công đoạn Cấp 0: chỉ chuyển `WAITING_QC` khi không còn công đoạn
      // FG nào dở, đếm lại trong `tx` sau khi ghi.
      if (operation.bomItem.itemType === ProductionJobBomItemType.FG) {
        await closeJobIfFinalAssemblyDone(tx, operation.productionJobId);
      }
    });
  }

  /** Đếm công đoạn của Job chưa `completedDate`, phía node FG hoặc non-FG; dùng cho gate `E210`. */
  private async countPendingOperations(
    executor: Database | DbTransaction,
    jobId: string,
    isFinalAssembly: boolean,
  ): Promise<number> {
    const [{ total }] = await executor
      .select({ total: count() })
      .from(productionJobOperations)
      .innerJoin(
        productionJobBomItems,
        eq(
          productionJobBomItems.id,
          productionJobOperations.productionJobBomItemId,
        ),
      )
      .where(
        and(
          eq(productionJobOperations.productionJobId, jobId),
          isFinalAssembly
            ? eq(productionJobBomItems.itemType, ProductionJobBomItemType.FG)
            : ne(productionJobBomItems.itemType, ProductionJobBomItemType.FG),
          isNull(productionJobOperations.completedDate),
        ),
      );

    return total;
  }

  private async getProductionJobOperationForUpdate(
    tx: DbTransaction,
    jobOperationId: string,
  ) {
    const [operation] = await tx
      .select()
      .from(productionJobOperations)
      .where(eq(productionJobOperations.id, jobOperationId))
      .for('update');

    if (!operation) {
      throw new AppException(ErrorCode.E091, HttpStatus.NOT_FOUND);
    }

    return operation;
  }
}
