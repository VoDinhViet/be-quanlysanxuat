import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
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
  or,
  sql,
} from 'drizzle-orm';
import lodash from 'lodash';

import { roundDecimal } from '../../common/utils/decimal.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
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
import { returnRemadeQuantity } from '../ncrs/ncrs.write.js';
import { OperationAccessService } from '../operations/operation-access.service.js';
import { ProductionJobsService } from '../production-jobs/production-jobs.service.js';
import {
  assertJobInProgress,
  closeJobIfFinalAssemblyDone,
  countPendingOperations,
  getOperationInputQuantities,
  syncJobSuspension,
} from '../production-jobs/production-jobs.query.js';
import {
  assertSupplyIssued,
  getSupplyShortages,
} from './production-execution.supply-check.query.js';
import type { CreateJobOperationReportReq } from './schemas/create-job-operation-report.req.schema.js';
import type { GetProductionExecutionJobsReq } from './schemas/get-production-execution-jobs.req.schema.js';
import type { GetProductionExecutionOperationsReq } from './schemas/get-production-execution-operations.req.schema.js';
import type { GetJobOperationReportsReq } from './schemas/get-job-operation-reports.req.schema.js';
import {
  JobOperationEvaluation,
  JobOperationProgress,
  ProductionExecutionOperationSort,
} from './production-execution.constant.js';
import { readyPartCondition } from './production-execution.query.js';
import type { ProductionJobBomItemRes } from '../production-jobs/schemas/production-job-bom-operation.res.schema.js';
import { z } from 'zod';
import {
  pageProductionExecutionJobResSchema,
  type PageProductionExecutionJobRes,
} from './schemas/page-production-execution-job.res.schema.js';
import {
  productionExecutionJobDetailResSchema,
  type ProductionExecutionJobDetailRes,
} from './schemas/production-execution-job-detail.res.schema.js';
import {
  productionExecutionOperationResSchema,
  type ProductionExecutionOperationRes,
} from './schemas/production-execution-operation.res.schema.js';
import {
  productionExecutionReportResSchema,
  type ProductionExecutionReportRes,
} from './schemas/production-execution-report.res.schema.js';
import {
  supplyStatusResSchema,
  type SupplyStatusRes,
} from './schemas/supply-status.res.schema.js';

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
    query: GetProductionExecutionOperationsReq,
    payload: JwtPayloadType,
  ): Promise<ProductionExecutionOperationRes[]> {
    const allowedOperationIds =
      await this.operationAccess.getAllowedOperationIds(payload);
    if (allowedOperationIds?.length === 0) {
      return [];
    }

    const keyword = query.q ? containsPattern(query.q) : undefined;
    const today = vnToday().toISOString().slice(0, 10);

    // Trạng thái công đoạn tính theo từng cặp Job × công đoạn (gộp qua mọi node), cùng luật với
    // `operationStatus` ở `getJobs` — để số trên thẻ khớp đúng badge "Trạng thái" của từng dòng.
    const isDoneExpr = sql`count(*) filter (where ${productionJobOperations.completedDate} is not null) = count(*)`;
    const jobOperationStatus = this.db
      .select({
        operationId: productionJobOperations.operationId,
        progress: sql<JobOperationProgress>`
          case
            when ${isDoneExpr} then ${JobOperationProgress.DONE}
            when max(${productionJobOperations.dueDate}) < ${today}::date then ${JobOperationProgress.OVERDUE}
            when coalesce(sum(${productionJobOperations.completedQuantity}), 0) > 0 or ${productionJobs.status} in (${ProductionJobStatus.IN_PROGRESS}, ${ProductionJobStatus.SUSPENDED}) then ${JobOperationProgress.NOT_DONE}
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
          query.partnerId ? eq(orders.partnerId, query.partnerId) : undefined,
          query.startDate ? gte(orders.dueDate, query.startDate) : undefined,
          query.endDate ? lte(orders.dueDate, query.endDate) : undefined,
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
        ...(query.sort === ProductionExecutionOperationSort.NAME
          ? [asc(operations.name), asc(operations.code)]
          : query.sort === ProductionExecutionOperationSort.REMAINING_JOB_COUNT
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

    return z.array(productionExecutionOperationResSchema).parse(
      waitingTiles.map((waitingTile) => ({
        ...waitingTile,
        isBusiest:
          waitingTile === busiestTile && waitingTile.waitingPartCount > 0,
      })),
    );
  }

  /**
   * Số node đã sẵn sàng làm ở từng công đoạn (luật ở `readyPartCondition`).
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
   * `MAX(due_date)` qua mọi node, từ đó suy ra `operationStatus` và `operationEvaluation`.
   */
  async getJobs(
    query: GetProductionExecutionJobsReq,
    payload: JwtPayloadType,
  ): Promise<OffsetPaginatedDto<PageProductionExecutionJobRes>> {
    // Một công đoạn cụ thể: kiểm quyền vào đúng công đoạn đó. Không truyền = "Tất cả công đoạn" —
    // giới hạn trong các công đoạn người dùng được phép (null = không giới hạn, [] = không
    // được vào công đoạn nào), mỗi dòng là một cặp Job × công đoạn.
    let allowedOperationIds: string[] | null = null;
    if (query.operationId) {
      await this.operationAccess.assertCanAccess(payload, query.operationId);
    } else {
      allowedOperationIds =
        await this.operationAccess.getAllowedOperationIds(payload);
      if (allowedOperationIds?.length === 0) {
        return new OffsetPaginatedDto([], new OffsetPaginationDto(0, query));
      }
    }

    const keyword = query.q ? containsPattern(query.q) : undefined;
    const where = and(
      query.operationId
        ? eq(productionJobOperations.operationId, query.operationId)
        : allowedOperationIds
          ? inArray(productionJobOperations.operationId, allowedOperationIds)
          : undefined,
      query.partnerId ? eq(orders.partnerId, query.partnerId) : undefined,
      query.startDate ? gte(orders.dueDate, query.startDate) : undefined,
      query.endDate ? lte(orders.dueDate, query.endDate) : undefined,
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
    // Hạn / ngày xong của Job = muộn nhất qua các node: công đoạn chỉ xong khi node cuối xong.
    const operationDueDateExpr = sql<Date | null>`max(${productionJobOperations.dueDate})`;
    const operationCompletedDateExpr = sql`max(${productionJobOperations.completedDate})`;
    const isDoneExpr = sql`count(*) filter (where ${productionJobOperations.completedDate} is not null) = count(*)`;
    const operationStatusExpr = sql<JobOperationProgress>`
      case
        when ${isDoneExpr} then ${JobOperationProgress.DONE}
        when ${operationDueDateExpr} < ${today}::date then ${JobOperationProgress.OVERDUE}
        when ${completedQuantitySumExpr} > 0 or ${productionJobs.status} in (${ProductionJobStatus.IN_PROGRESS}, ${ProductionJobStatus.SUSPENDED}) then ${JobOperationProgress.NOT_DONE}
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
    // `operationStatus` và số node sẵn sàng là giá trị gộp nên chỉ lọc được bằng HAVING, không đặt
    // trong `where`.
    const groupFilter = and(
      query.operationStatus
        ? sql`${operationStatusExpr} = ${query.operationStatus}`
        : undefined,
      query.ready ? sql`${waitingPartCountExpr} > 0` : undefined,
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
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db.select({ total: count() }).from(matchingJobOperations),
    ]);

    return new OffsetPaginatedDto(
      z.array(pageProductionExecutionJobResSchema).parse(jobOperations),
      new OffsetPaginationDto(total, query),
    );
  }

  /** Header của Job cho màn "Thực hiện sản xuất" — chỉ khi Job có công đoạn `operationId` và người
   * dùng được phép làm việc ở công đoạn đó. */
  async getJob(
    productionJobId: string,
    operationId: string,
    payload: JwtPayloadType,
  ): Promise<ProductionExecutionJobDetailRes> {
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

    return productionExecutionJobDetailResSchema.parse({
      ...detail,
      imageFile: item?.imageFile?.id ? item.imageFile : null,
    });
  }

  async getJobOperations(
    productionJobId: string,
    operationId: string,
    payload: JwtPayloadType,
  ): Promise<ProductionJobBomItemRes[]> {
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
    query: GetJobOperationReportsReq,
    payload: JwtPayloadType,
  ): Promise<OffsetPaginatedDto<ProductionExecutionReportRes>> {
    const allowedOperationIds =
      await this.operationAccess.getAllowedOperationIds(payload);
    if (query.operationId) {
      this.operationAccess.assertOperationAllowed(
        allowedOperationIds,
        query.operationId,
      );
    }

    const where = and(
      eq(productionJobOperations.productionJobId, productionJobId),
      allowedOperationIds
        ? inArray(productionJobOperations.operationId, allowedOperationIds)
        : undefined,
      query.jobOperationId
        ? eq(productionJobOperations.id, query.jobOperationId)
        : undefined,
      query.operationId
        ? eq(productionJobOperations.operationId, query.operationId)
        : undefined,
      query.bomItemId
        ? eq(productionJobOperations.productionJobBomItemId, query.bomItemId)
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
        limit: query.limit,
        offset: getOffset(query),
      }),
      this.db
        .select({ total: count() })
        .from(productionJobOperationReports)
        .where(reportFiltersOf(productionJobOperationReports)),
    ]);

    const reportDtos = reports.map((report) =>
      productionExecutionReportResSchema.parse({
        ...report,
        operation: report.productionJobOperation,
        bomItem: report.productionJobOperation.bomItem,
        creator: report.creatorBy,
        files: report.files.map(({ file }) => file),
      }),
    );

    return new OffsetPaginatedDto(
      reportDtos,
      new OffsetPaginationDto(total, query),
    );
  }

  async getSupplyStatus(
    jobOperationId: string,
    quantity: number,
    payload: JwtPayloadType,
  ): Promise<SupplyStatusRes> {
    const operation = await this.db.query.productionJobOperations.findFirst({
      columns: { operationId: true, productionJobId: true },
      where: { id: jobOperationId },
    });

    if (!operation) {
      throw new AppException(ErrorCode.E091, HttpStatus.NOT_FOUND);
    }

    await this.operationAccess.assertCanAccess(payload, operation.operationId);

    const shortages = await getSupplyShortages(
      this.db,
      operation.productionJobId,
      new Map([[jobOperationId, quantity]]),
    );

    return supplyStatusResSchema.parse({ shortages });
  }

  /** Báo cáo sản lượng cộng dồn (không ghi đè). Xem `docs/CODEMAPS/production.md`. */
  async createJobOperationReport(
    jobOperationId: string,
    body: CreateJobOperationReportReq,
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

    assertJobInProgress(operation.productionJob.status);

    if (operation.manualClosedAt) {
      throw new AppException(ErrorCode.E364, HttpStatus.CONFLICT);
    }

    const rejectedQuantityDelta = body.rejectedQuantityDelta ?? 0;

    if (body.completedQuantityDelta === 0 && rejectedQuantityDelta === 0) {
      throw new AppException(ErrorCode.E346, HttpStatus.BAD_REQUEST);
    }

    // Bước Lắp ráp (node `itemType = 'FG'`) chỉ mở khi mọi node khác của Job đã báo hoàn thành đủ
    // (`E210`). Job theo luật ngưỡng NG không dùng cổng này: mức đầu vào chặn thay (xem bên dưới).
    if (
      !operation.productionJob.usesNgThreshold &&
      operation.bomItem.itemType === ProductionJobBomItemType.FG
    ) {
      const pendingCount = await countPendingOperations(
        this.db,
        operation.productionJobId,
        false,
      );

      if (pendingCount > 0) {
        throw new AppException(ErrorCode.E210, HttpStatus.BAD_REQUEST);
      }
    }

    if (body.imageFileIds?.length) {
      await this.filesService.linkFiles(body.imageFileIds);
    }

    const plannedQuantity = operation.bomItem.plannedQuantity;

    await this.db.transaction(async (tx) => {
      // Trước khi khoá dòng công đoạn: khoá theo JOB của phép kiểm vật tư.
      await assertSupplyIssued(
        tx,
        operation.productionJobId,
        new Map([
          [jobOperationId, body.completedQuantityDelta + rejectedQuantityDelta],
        ]),
      );

      const lockedOperation = await this.getProductionJobOperationForUpdate(
        tx,
        jobOperationId,
      );

      // Đóng tay có thể xảy ra giữa lúc đọc ngoài transaction và lúc khoá dòng.
      if (lockedOperation.manualClosedAt) {
        throw new AppException(ErrorCode.E364, HttpStatus.CONFLICT);
      }

      const newCompletedQuantity =
        lockedOperation.completedQuantity + body.completedQuantityDelta;
      const newRejectedQuantity =
        lockedOperation.rejectedQuantity + rejectedQuantityDelta;

      const roundedNewCompleted = roundDecimal(newCompletedQuantity);
      let isCompleted: boolean;

      if (operation.productionJob.usesNgThreshold) {
        const inputQuantity = await this.getInputQuantity(tx, operation);

        if (
          roundedNewCompleted + roundDecimal(newRejectedQuantity) >
          inputQuantity
        ) {
          throw new AppException(
            ErrorCode.E376,
            HttpStatus.BAD_REQUEST,
            `SL đạt + NG không được vượt mức đầu vào ${inputQuantity}.`,
          );
        }

        // Không tự hoàn thành: người báo xác nhận đóng công đoạn khi SL đạt chạm mức yêu cầu.
        isCompleted = false;
      } else {
        // Chỉ trần SL đạt: SL NG cộng dồn không bị giới hạn bởi `plannedQuantity`, để công đoạn
        // đã có NG vẫn báo bù được cho đến khi SL đạt chạm đủ kế hoạch.
        const roundedPlanned = roundDecimal(plannedQuantity);

        if (roundedNewCompleted > roundedPlanned) {
          throw new AppException(
            ErrorCode.E256,
            HttpStatus.BAD_REQUEST,
            'SL hoàn thành không được vượt quá SL kế hoạch.',
          );
        }

        isCompleted = roundedNewCompleted >= roundedPlanned;
      }

      const [report] = await tx
        .insert(productionJobOperationReports)
        .values({
          productionJobOperationId: jobOperationId,
          completedQuantityDelta: body.completedQuantityDelta,
          rejectedQuantityDelta,
          completedDate: vnToday(),
          note: body.note,
          createdBy: payload.userId,
        })
        .returning({ id: productionJobOperationReports.id });

      if (body.imageFileIds?.length) {
        await tx.insert(productionJobOperationReportFiles).values(
          body.imageFileIds.map((fileId) => ({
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
          completedDate: isCompleted
            ? (lockedOperation.completedDate ?? vnToday())
            : null,
        })
        .where(eq(productionJobOperations.id, jobOperationId));

      if (operation.bomItem.itemType === ProductionJobBomItemType.FG) {
        // Bước cuối của Job làm mới cụm: cụm đạt trả về công đoạn NG của Job gốc.
        if (!operation.successorId && body.completedQuantityDelta > 0) {
          await returnRemadeQuantity(
            tx,
            operation,
            body.completedQuantityDelta,
            payload.userId,
          );
        }
        // Node FG có thể có nhiều công đoạn: chỉ chuyển `WAITING_QC` khi không còn công đoạn
        // FG nào dở, đếm lại trong `tx` sau khi ghi.
        await closeJobIfFinalAssemblyDone(tx, operation.productionJobId);
      }

      // NG vừa báo có thể làm node vượt mức: Job theo ngưỡng NG sang `SUSPENDED` chờ NCR.
      if (operation.productionJob.usesNgThreshold) {
        await syncJobSuspension(tx, operation.productionJobId, payload.userId);
      }
    });
  }

  /**
   * Mức đầu vào còn dùng được của công đoạn (Job theo luật ngưỡng NG). Chỉ báo được khi mọi bước
   * đứng trước đã xong (`E210`), nên mức đầu vào không còn tăng sau lần báo này.
   */
  private async getInputQuantity(
    tx: DbTransaction,
    operation: { id: string; productionJob: { id: string; ngPercent: number } },
  ): Promise<number> {
    const [{ pendingPredecessors }] = await tx
      .select({ pendingPredecessors: count() })
      .from(productionJobOperations)
      .where(
        and(
          eq(productionJobOperations.successorId, operation.id),
          isNull(productionJobOperations.completedDate),
        ),
      );

    if (pendingPredecessors > 0) {
      throw new AppException(ErrorCode.E210, HttpStatus.BAD_REQUEST);
    }

    const inputQuantities = await getOperationInputQuantities(
      tx,
      operation.productionJob,
    );

    return roundDecimal(inputQuantities.get(operation.id) ?? 0);
  }

  /** Đếm công đoạn của Job chưa `completedDate`, phía node FG hoặc non-FG; dùng cho gate `E210`. */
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
