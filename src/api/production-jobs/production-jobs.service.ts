import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { format } from 'date-fns';
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  inArray,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { groupBy } from '../../common/utils/array.js';
import { getFileTimestamp, vnToday, vnZone } from '../../common/utils/time.js';
import { formatDecimal, roundDecimal } from '../../common/utils/decimal.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  businessPartners,
  files,
  items,
  ncrs,
  orders,
  productionJobBomItems,
  ProductionJobBomItemType,
  productionJobIssues,
  productionJobItems,
  ProductionJobLogAction,
  productionJobLogs,
  productionJobNotes,
  productionJobOperations,
  productionOrderItems,
  productionJobs,
  ProductionJobStatus,
  productionJobUnits,
  ProductionOrderNcrAction,
  productionOrders,
  SuppliedByParty,
  units,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { getOqcRequestableQuantity } from '../oqc/oqc.query.js';
import {
  getAllowedRejectedQuantity,
  getOperationInputQuantities,
} from './production-jobs.query.js';
import {
  FormTemplateType,
  buildFormPdfFileName,
} from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { issuedQuantityByJobItemSubquery } from '../inventory-requisitions/inventory-requisitions.query.js';
import {
  availableQuantityByItemSubquery,
  getAvailableQuantities,
} from '../inventory/available-quantity.query.js';
import { balanceByItemSubquery } from '../inventory/inventory.query.js';
import { PurchaseRequestsService } from '../purchase-requests/purchase-requests.service.js';
import { PurchaseRequestShortageItem } from '../purchase-requests/types/shortage-request.type.js';
import { UsersService } from '../users/users.service.js';
import type { ExportProductionJobsPlanReq } from './schemas/export-production-jobs-plan.req.schema.js';
import type { CreateProductionJobIssuesReq } from './schemas/create-production-job-issues.req.schema.js';
import type { UpdateProductionJobIssueReq } from './schemas/update-production-job-issue.req.schema.js';
import type { UpdateProductionJobSuppliedByReq } from './schemas/update-production-job-supplied-by.req.schema.js';
import type { CreateProductionJobNoteReq } from './schemas/create-production-job-note.req.schema.js';
import type { GetProductionJobBomReq } from './schemas/get-production-job-bom.req.schema.js';
import type { GetProductionJobLogsReq } from './schemas/get-production-job-logs.req.schema.js';
import type { GetProductionJobNotesReq } from './schemas/get-production-job-notes.req.schema.js';
import type { GetProductionJobStatsReq } from './schemas/get-production-job-stats.req.schema.js';
import type { GetProductionJobsReq } from './schemas/get-production-jobs.req.schema.js';
import type { UpdateProductionJobOperationDueDateReq } from './schemas/update-production-job-operation-due-date.req.schema.js';
import type { UpdateProductionJobOperationsPlanReq } from './schemas/update-production-job-operations-plan.req.schema.js';
import {
  addJobIssues,
  removeJobIssue,
  updateJobIssue,
  updateJobNodeSuppliedBy,
} from './production-job-issues.query.js';
import {
  clearJobSnapshot,
  createJobSnapshot,
  type SnapshotOptions,
} from './production-job-snapshot.query.js';
import { z } from 'zod';
import {
  productionJobBomItemResSchema,
  type ProductionJobBomItemRes,
} from './schemas/production-job-bom-operation.res.schema.js';
import {
  productionJobDetailResSchema,
  type ProductionJobDetailRes,
} from './schemas/production-job-detail.res.schema.js';
import {
  productionJobIssueResSchema,
  type ProductionJobIssueRes,
} from './schemas/production-job-issue.res.schema.js';
import {
  productionJobLogResSchema,
  type ProductionJobLogRes,
} from './schemas/production-job-log.res.schema.js';
import {
  productionJobNoteResSchema,
  type ProductionJobNoteRes,
} from './schemas/production-job-note.res.schema.js';
import {
  productionJobPlanOperationResSchema,
  type ProductionJobPlanOperationRes,
} from './schemas/production-job-plan-operation.res.schema.js';
import {
  productionJobStatsResSchema,
  type ProductionJobStatsRes,
} from './schemas/production-job-stats.res.schema.js';
import {
  productionJobResSchema,
  type ProductionJobRes,
} from './schemas/production-job.res.schema.js';

const NCR_ACTION_PLAN_LABELS: Record<ProductionOrderNcrAction, string> = {
  [ProductionOrderNcrAction.REWORK]: 'sửa chữa',
  [ProductionOrderNcrAction.REMAKE]: 'làm mới',
};

/**
 * Job sản xuất: 1 sản phẩm (FG) = 1 Job trong một LSX. Không có route tạo Job; `createJobs` chỉ
 * được gọi từ transaction duyệt LSX và tạo LSX phụ của NCR. Snapshot dựng ngay lúc tạo Job, chụp
 * lại được khi còn `PENDING` (`reloadSnapshot`); Job không đọc sống từ sản phẩm. Vòng đời và rule:
 * `docs/CODEMAPS/production.md`.
 */
@Injectable()
export class ProductionJobsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly purchaseRequestsService: PurchaseRequestsService,
    private readonly usersService: UsersService,
    private readonly pdfRendererService: PdfRendererService,
  ) {}

  /** Kế hoạch sản xuất (BM 08-01): mỗi dòng 1 Job; "Yêu cầu kỹ thuật", Ghi chú và ô ký để trống. */
  async exportProductionPlanPdf(
    query: ExportProductionJobsPlanReq,
  ): Promise<StreamableFile> {
    const jobRows = await this.db
      .select({
        quantity: productionJobs.quantity,
        itemRevision: productionJobs.itemRevision,
        ncrAction: productionOrders.ncrAction,
        item: getTableColumns(items),
        order: getTableColumns(orders),
        partner: getTableColumns(businessPartners),
      })
      .from(productionJobs)
      .innerJoin(items, eq(items.id, productionJobs.itemId))
      .innerJoin(
        productionOrders,
        eq(productionOrders.id, productionJobs.productionOrderId),
      )
      .innerJoin(orders, eq(orders.id, productionOrders.orderId))
      .leftJoin(businessPartners, eq(businessPartners.id, orders.partnerId))
      .where(inArray(productionJobs.id, query.jobIds))
      .orderBy(asc(orders.dueDate), asc(productionJobs.code));

    if (jobRows.length === 0) {
      throw new AppException(ErrorCode.E082, HttpStatus.NOT_FOUND);
    }

    const partnerNames = [
      ...new Set(jobRows.map((row) => row.partner?.name ?? '').filter(Boolean)),
    ];
    const totalQuantity = jobRows.reduce((sum, row) => sum + row.quantity, 0);

    const context = {
      partner_name: partnerNames.join(', '),
      report_code: `KH-${getFileTimestamp()}`,
      report_date: format(new Date(), 'dd/MM/yyyy', { in: vnZone }),
      total_quantity: formatDecimal(totalQuantity),
      jobs: jobRows.map((row, index) => ({
        stt: index + 1,
        item_code: row.item.code,
        revision: row.itemRevision,
        item_name: row.item.name,
        quantity: formatDecimal(row.quantity),
        technical_requirements: '',
        po_code: row.order.code,
        ncr_label: row.ncrAction ? NCR_ACTION_PLAN_LABELS[row.ncrAction] : '',
        completion_deadline: row.order.dueDate
          ? format(row.order.dueDate, 'dd/MM/yyyy', { in: vnZone })
          : '',
        note: '',
      })),
    };

    const buffer = await this.pdfRendererService.render(
      FormTemplateType.PRODUCTION_PLAN,
      context,
    );

    const fileName = buildFormPdfFileName(FormTemplateType.PRODUCTION_PLAN);
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  /** `.select()` thủ công vì `q` lọc trên bảng join (`productionOrders`/`orders`/`items`). */
  async getProductionJobs(
    query: GetProductionJobsReq,
  ): Promise<OffsetPaginatedDto<ProductionJobRes>> {
    const where = and(
      this.buildProductionJobFilter(query),
      query.statuses?.length
        ? inArray(productionJobs.status, query.statuses)
        : query.status
          ? eq(productionJobs.status, query.status)
          : undefined,
    );

    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: productionJobs.id,
          code: productionJobs.code,
          orderCode: orders.code,
          buyerPoNo: orders.buyerPoNo,
          item: {
            ...getTableColumns(items),
            revision: productionJobs.itemRevision,
          },
          revision: productionJobs.itemRevision,
          partner: getTableColumns(businessPartners),
          imageFile: getTableColumns(files),
          quantity: productionJobs.quantity,
          orderDate: orders.orderDate,
          dueDate: orders.dueDate,
          status: productionJobs.status,
          ncrAction: productionOrders.ncrAction,
        })
        .from(productionJobs)
        .innerJoin(
          productionOrders,
          eq(productionOrders.id, productionJobs.productionOrderId),
        )
        .innerJoin(orders, eq(orders.id, productionOrders.orderId))
        .leftJoin(businessPartners, eq(businessPartners.id, orders.partnerId))
        .innerJoin(items, eq(items.id, productionJobs.itemId))
        .leftJoin(files, eq(files.id, items.imageFileId))
        .where(where)
        .orderBy(desc(productionJobs.createdAt), desc(orders.createdAt))
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db
        .select({ total: count() })
        .from(productionJobs)
        .innerJoin(
          productionOrders,
          eq(productionOrders.id, productionJobs.productionOrderId),
        )
        .innerJoin(orders, eq(orders.id, productionOrders.orderId))
        .innerJoin(items, eq(items.id, productionJobs.itemId))
        .where(where),
    ]);

    return new OffsetPaginatedDto(
      z.array(productionJobResSchema).parse(rows),
      new OffsetPaginationDto(total, query),
    );
  }

  /** Cùng bộ lọc với `getProductionJobs` trừ trạng thái, để số của mỗi trạng thái khớp số dòng
   * danh sách khi lọc theo trạng thái đó. */
  async getProductionJobStats(
    query: GetProductionJobStatsReq,
  ): Promise<ProductionJobStatsRes> {
    const countByStatus = (status: ProductionJobStatus) =>
      count(sql`case when ${productionJobs.status} = ${status} then 1 end`);

    const [jobStats] = await this.db
      .select({
        total: count(),
        pending: countByStatus(ProductionJobStatus.PENDING),
        inProgress: countByStatus(ProductionJobStatus.IN_PROGRESS),
        suspended: countByStatus(ProductionJobStatus.SUSPENDED),
        waitingQc: countByStatus(ProductionJobStatus.WAITING_QC),
        waitingDelivery: countByStatus(ProductionJobStatus.WAITING_DELIVERY),
        completed: countByStatus(ProductionJobStatus.COMPLETED),
      })
      .from(productionJobs)
      .innerJoin(
        productionOrders,
        eq(productionOrders.id, productionJobs.productionOrderId),
      )
      .innerJoin(orders, eq(orders.id, productionOrders.orderId))
      .innerJoin(items, eq(items.id, productionJobs.itemId))
      .where(this.buildProductionJobFilter(query));

    return productionJobStatsResSchema.parse(jobStats);
  }

  async getProductionJob(jobId: string): Promise<ProductionJobDetailRes> {
    return productionJobDetailResSchema.parse(
      await this.getProductionJobRecord(jobId),
    );
  }

  /** Bản ghi thô của chi tiết Job, chưa qua schema. Schema nào mở rộng `productionJobDetailResSchema`
   * phải parse từ bản ghi này: `fileResSchema` đọc `storageKey`, mà `FileRes` đã parse không còn
   * `storageKey` nên parse lần hai làm hỏng `url`. */
  async getProductionJobRecord(jobId: string) {
    const [job] = await this.db
      .select({
        id: productionJobs.id,
        code: productionJobs.code,
        productionOrderId: productionJobs.productionOrderId,
        ncrAction: productionOrders.ncrAction,
        ncrId: productionOrders.ncrId,
        ncrCode: ncrs.code,
        order: getTableColumns(orders),
        partner: getTableColumns(businessPartners),
        itemId: productionJobs.itemId,
        quantity: productionJobs.quantity,
        status: productionJobs.status,
        startedBy: productionJobs.startedBy,
        startedAt: productionJobs.startedAt,
        snapshotLoadedAt: productionJobs.snapshotLoadedAt,
        snapshotEditedAt: productionJobs.snapshotEditedAt,
        operationsApprovedBy: productionJobs.operationsApprovedBy,
        operationsApprovedAt: productionJobs.operationsApprovedAt,
        createdAt: productionJobs.createdAt,
        updatedAt: productionJobs.updatedAt,
        item: {
          ...getTableColumns(items),
          revision: productionJobs.itemRevision,
        },
        revision: productionJobs.itemRevision,
        unit: getTableColumns(units),
      })
      .from(productionJobs)
      .innerJoin(
        productionOrders,
        eq(productionOrders.id, productionJobs.productionOrderId),
      )
      .innerJoin(orders, eq(orders.id, productionOrders.orderId))
      .leftJoin(ncrs, eq(ncrs.id, productionOrders.ncrId))
      .leftJoin(businessPartners, eq(businessPartners.id, orders.partnerId))
      .innerJoin(items, eq(items.id, productionJobs.itemId))
      .leftJoin(units, eq(units.id, items.unitId))
      .where(eq(productionJobs.id, jobId));

    if (!job) {
      throw new AppException(ErrorCode.E082, HttpStatus.NOT_FOUND);
    }

    const [oqcRequestableQuantity, productFiles] = await Promise.all([
      getOqcRequestableQuantity(this.db, jobId),
      this.db.query.itemFiles.findMany({
        where: { itemId: job.itemId },
        with: { file: true },
        orderBy: { createdAt: 'asc', id: 'asc' },
      }),
    ]);

    return { ...job, oqcRequestableQuantity, productFiles };
  }

  /**
   * Nhu cầu vật tư của Job: đọc `production_job_issues` (1 dòng/vật tư, `requiredQty` = định mức
   * BOM × SL Job, chụp lúc tạo Job hoặc tải lại snapshot) join `productionJobItems` và
   * `productionJobUnits`.
   *
   * Rules:
   * - `getTableColumns` lồng dưới `item`/`unit` vì `code`/`name` trùng tên giữa hai bảng; DTO
   *   (`@Expose()`) lọc chỉ còn `code`/`name`.
   * - `.select()` thủ công vì `q` và `orderBy` chạm bảng join.
   * - Hai `innerJoin` không rơi dòng nào vì cả hai FK đều `NOT NULL`, nên `count()` khớp trang.
   * - `usages` gom các node `SUPPLY` cùng vật tư trong bản chụp bằng subquery `json_agg`, để trang
   *   vẫn một câu SQL. Sản phẩm lấy theo chủ công đoạn, không có thì node cha (Job cũ), cuối cùng
   *   là sản phẩm của Job. Vật tư thêm tay ở Job không có node nên ra `[]`.
   */
  async getProductionJobBom(
    jobId: string,
    query: GetProductionJobBomReq,
  ): Promise<OffsetPaginatedDto<ProductionJobIssueRes>> {
    await this.ensureJobExists(jobId);

    const keyword = query.q ? containsPattern(query.q) : undefined;
    const where = and(
      eq(productionJobIssues.productionJobId, jobId),
      keyword
        ? or(
            unaccentILike(productionJobItems.code, keyword),
            unaccentILike(productionJobItems.name, keyword),
          )
        : undefined,
    );

    // "Theo dõi đã lãnh" — Đã lãnh đọc qua hàm thuần của module `inventory-requisitions`
    // (`docs/CODEMAPS/inventory.md`), không qua DI, cùng tiền lệ `hasPendingIqcForItems`.
    const issued = issuedQuantityByJobItemSubquery(this.db);
    // Tồn thực tế + khả dụng cùng nguồn với màn Tồn kho vật tư, đọc theo vật tư sống (`itemId`).
    const onHandByItem = balanceByItemSubquery(this.db);
    const availableByItem = availableQuantityByItemSubquery(this.db);

    const node = productionJobBomItems;
    const stepOwner = alias(productionJobBomItems, 'step_owner');
    const parentNode = alias(productionJobBomItems, 'parent_node');
    const usages = sql<unknown[]>`coalesce((
      select json_agg(json_build_object(
        'id', ${node.id},
        'productCode', coalesce(${stepOwner.code}, ${parentNode.code}, ${items.code}),
        'productRevision', case
          when ${stepOwner.id} is not null then ${stepOwner.revision}
          when ${parentNode.id} is not null then ${parentNode.revision}
          else coalesce(${productionJobs.itemRevision}, ${items.revision})
        end,
        'operationName', ${productionJobOperations.name},
        'plannedQuantity', ${node.plannedQuantity},
        'suppliedBy', ${node.suppliedBy}
      ) order by ${node.level}, ${node.sortOrder}, ${node.id})
      from ${node}
      left join ${productionJobOperations} on ${productionJobOperations.id} = ${node.productionJobOperationId}
      left join ${productionJobBomItems} ${stepOwner} on ${stepOwner.id} = ${productionJobOperations.productionJobBomItemId}
      left join ${productionJobBomItems} ${parentNode} on ${parentNode.id} = ${node.parentId}
      left join ${productionJobs} on ${productionJobs.id} = ${node.productionJobId}
      left join ${items} on ${items.id} = ${productionJobs.itemId}
      where ${node.productionJobId} = ${jobId}
        and ${node.itemType} = ${ProductionJobBomItemType.SUPPLY}
        and ${node.itemId} = ${productionJobIssues.itemId}
    ), '[]'::json)`;

    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: productionJobIssues.id,
          item: getTableColumns(productionJobItems),
          unit: getTableColumns(productionJobUnits),
          imageFile: getTableColumns(files),
          onHand: sql<number>`coalesce(${onHandByItem.onHand}, 0)`.mapWith(
            Number,
          ),
          availableQuantity:
            sql<number>`coalesce(${availableByItem.availableQuantity}, 0)`.mapWith(
              Number,
            ),
          requiredQty: productionJobIssues.requiredQty,
          issuedQuantity: sql<number>`coalesce(${issued.quantity}, 0)`.mapWith(
            Number,
          ),
          usages,
        })
        .from(productionJobIssues)
        .innerJoin(
          productionJobItems,
          eq(productionJobItems.id, productionJobIssues.productionJobItemId),
        )
        .innerJoin(
          productionJobUnits,
          eq(productionJobUnits.id, productionJobIssues.productionJobUnitId),
        )
        .leftJoin(files, eq(files.id, productionJobIssues.imageFileId))
        .leftJoin(
          issued,
          and(
            eq(issued.productionJobId, jobId),
            eq(issued.itemId, productionJobIssues.itemId),
          ),
        )
        .leftJoin(
          onHandByItem,
          eq(onHandByItem.itemId, productionJobIssues.itemId),
        )
        .leftJoin(
          availableByItem,
          eq(availableByItem.itemId, productionJobIssues.itemId),
        )
        .where(where)
        .orderBy(asc(productionJobItems.code), asc(productionJobIssues.id))
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db
        .select({ total: count() })
        .from(productionJobIssues)
        .innerJoin(
          productionJobItems,
          eq(productionJobItems.id, productionJobIssues.productionJobItemId),
        )
        .where(where),
    ]);

    const lines = rows.map((row) => ({
      ...row,
      remainingQuantity: Math.max(row.requiredQty - row.issuedQuantity, 0),
    }));

    return new OffsetPaginatedDto(
      z.array(productionJobIssueResSchema).parse(lines),
      new OffsetPaginationDto(total, query),
    );
  }

  /**
   * Công đoạn của Job (cả `INHOUSE` lẫn `OUTSOURCE`) nhóm theo BOM item chứa nó; nguồn duy nhất để
   * lấy `production_job_operations.id` cho báo cáo sản lượng. `plannedQuantity` lấy từ BOM item
   * snapshot. `operationId` lọc chỉ giữ BOM item có đúng công đoạn đó (màn "Thực hiện sản xuất").
   * Không phân trang vì số BOM item của một Job nhỏ. Nhóm xếp theo `sortOrder` của bản chụp, tức
   * thứ tự lắp: sản phẩm con trước sản phẩm nó lắp vào.
   */
  async getProductionJobOperations(
    jobId: string,
    operationId?: string,
  ): Promise<ProductionJobBomItemRes[]> {
    const job = await this.ensureJobExists(jobId);

    const [bomItems, jobOperations, ngAllowance] = await Promise.all([
      this.db
        .select({
          ...getTableColumns(productionJobBomItems),
          imageFile: getTableColumns(files),
        })
        .from(productionJobBomItems)
        .leftJoin(files, eq(files.id, productionJobBomItems.imageFileId))
        .where(eq(productionJobBomItems.productionJobId, jobId))
        .orderBy(
          asc(productionJobBomItems.sortOrder),
          asc(productionJobBomItems.id),
        ),
      this.db
        .select()
        .from(productionJobOperations)
        .where(eq(productionJobOperations.productionJobId, jobId))
        .orderBy(
          asc(productionJobOperations.sortOrder),
          asc(productionJobOperations.createdAt),
        ),
      this.db.query.productionOrders.findFirst({
        columns: { allowedNgPercent: true, allowedNgQuantity: true },
        where: { id: job.productionOrderId },
      }),
    ]);

    const manualClosers = await this.getManualClosers(jobOperations);

    const operationsByBomItemId = groupBy(
      jobOperations,
      (operation) => operation.productionJobBomItemId,
    );

    // Tra trên toàn bộ công đoạn của Job vì bước kế tiếp có thể không khớp `operationId` đang lọc.
    const jobOperationNameById = new Map(
      jobOperations.map((operation) => [operation.id, operation.name]),
    );

    // Cùng luật với `readyPartCondition` (production-execution.query.ts).
    const predecessorsBySuccessorId = groupBy(
      jobOperations.filter((operation) => operation.successorId),
      (operation) => operation.successorId,
    );
    const isReady = (operation: (typeof jobOperations)[number]) => {
      const predecessors = predecessorsBySuccessorId.get(operation.id) ?? [];

      return (
        job.status === ProductionJobStatus.IN_PROGRESS &&
        operation.operationId !== null &&
        !operation.completedDate &&
        predecessors.every((predecessor) => predecessor.completedDate)
      );
    };

    // Job theo luật ngưỡng NG: mức đầu vào từng công đoạn; mức NG cho phép tính theo NG% của Job.
    const inputQuantities = job.usesNgThreshold
      ? await getOperationInputQuantities(this.db, job)
      : null;

    const groups = bomItems
      .map((bomItem) => {
        const nodeOperations = operationsByBomItemId.get(bomItem.id) ?? [];
        const allowedRejectedQuantity = getAllowedRejectedQuantity(
          job.usesNgThreshold
            ? { allowedNgPercent: job.ngPercent, allowedNgQuantity: null }
            : ngAllowance,
          bomItem.plannedQuantity,
        );
        // NG cộng dồn theo node ở Job theo luật ngưỡng, từng công đoạn ở Job cũ.
        const nodeRejectedQuantity = roundDecimal(
          nodeOperations.reduce(
            (total, operation) => total + operation.rejectedQuantity,
            0,
          ),
        );

        const operations = nodeOperations
          .filter(
            (operation) =>
              !operationId || operation.operationId === operationId,
          )
          .map((operation) => ({
            ...operation,
            plannedQuantity: bomItem.plannedQuantity,
            manualClosedBy:
              manualClosers.get(operation.manualClosedBy ?? '') ?? null,
            inputQuantity: inputQuantities?.get(operation.id) ?? null,
            allowedRejectedQuantity,
            // Job theo ngưỡng NG: NG cộng dồn cả node, chỉ gắn cờ ở công đoạn đã có NG.
            isRejectedOverAllowance:
              allowedRejectedQuantity !== null &&
              (job.usesNgThreshold
                ? operation.rejectedQuantity > 0 &&
                  nodeRejectedQuantity > allowedRejectedQuantity
                : roundDecimal(operation.rejectedQuantity) >
                  allowedRejectedQuantity),
            nextOperationName: operation.successorId
              ? (jobOperationNameById.get(operation.successorId) ?? null)
              : null,
            isReady: isReady(operation),
          }));

        return { ...bomItem, operations };
      })
      .filter((bomItem) => bomItem.operations.length > 0);

    return z.array(productionJobBomItemResSchema).parse(groups);
  }

  /** Người đóng tay các công đoạn, tra một lần theo id để gắn vào DTO. */
  private async getManualClosers(
    jobOperations: { manualClosedBy: string | null }[],
  ) {
    const userIds = [
      ...new Set(
        jobOperations.flatMap((operation) =>
          operation.manualClosedBy ? [operation.manualClosedBy] : [],
        ),
      ),
    ];

    if (userIds.length === 0) {
      return new Map<string, { id: string; code: string; fullName: string }>();
    }

    const closers = await this.db.query.users.findMany({
      columns: { id: true, code: true, fullName: true },
      where: { id: { in: userIds } },
    });

    return new Map(closers.map((closer) => [closer.id, closer]));
  }

  async createProductionJobNote(
    jobId: string,
    body: CreateProductionJobNoteReq,
    userId: string,
  ): Promise<void> {
    await this.ensureJobExists(jobId);

    await this.db.insert(productionJobNotes).values({
      productionJobId: jobId,
      content: body.content,
      createdBy: userId,
    });
  }

  /**
   * Đặt/sửa hạn công đoạn — cột kế hoạch duy nhất sửa được trên snapshot; không chạm tiến độ.
   * Cho phép cả công đoạn `OUTSOURCE` (khác `createJobOperationReport` chặn `E260`) vì hạn là kế
   * hoạch, không phải số liệu OS-IN tự ghi.
   */
  async updateProductionJobOperationDueDate(
    jobId: string,
    jobOperationId: string,
    body: UpdateProductionJobOperationDueDateReq,
  ): Promise<void> {
    const job = await this.ensureJobExists(jobId);

    this.ensureStatus(job.status, [ProductionJobStatus.IN_PROGRESS]);
    if (body.dueDate < vnToday()) {
      throw new AppException(ErrorCode.E338, HttpStatus.UNPROCESSABLE_ENTITY);
    }

    const result = await this.db
      .update(productionJobOperations)
      .set({ dueDate: body.dueDate })
      .where(
        and(
          eq(productionJobOperations.id, jobOperationId),
          eq(productionJobOperations.productionJobId, jobId),
        ),
      )
      .returning({ id: productionJobOperations.id });

    if (result.length === 0) {
      throw new AppException(ErrorCode.E091, HttpStatus.NOT_FOUND);
    }
  }

  async getProductionJobPlanOperations(
    jobId: string,
  ): Promise<ProductionJobPlanOperationRes[]> {
    await this.ensureJobExists(jobId);

    const [bomItems, jobOperations] = await Promise.all([
      this.db
        .select({
          id: productionJobBomItems.id,
          code: productionJobBomItems.code,
          level: productionJobBomItems.level,
        })
        .from(productionJobBomItems)
        .where(eq(productionJobBomItems.productionJobId, jobId)),
      this.db
        .select()
        .from(productionJobOperations)
        .where(eq(productionJobOperations.productionJobId, jobId))
        .orderBy(
          asc(productionJobOperations.sortOrder),
          asc(productionJobOperations.createdAt),
        ),
    ]);

    const bomItemCodeById = new Map<string, string>();
    const bomItemLevelById = new Map<string, number>();
    for (const b of bomItems) {
      if (b.code) bomItemCodeById.set(b.id, b.code);
      bomItemLevelById.set(b.id, b.level);
    }

    const groupedMap = new Map<
      string,
      {
        key: string;
        name: string;
        code: string;
        operationIds: string[];
        bomItemCodes: string[];
        dueDate: Date | null;
        sortOrder: number;
        level: number;
      }
    >();

    for (const op of jobOperations) {
      const groupKey = (op.operationId || op.code || op.name)
        .trim()
        .toLowerCase();
      const bomCode = bomItemCodeById.get(op.productionJobBomItemId);
      const level = bomItemLevelById.get(op.productionJobBomItemId) ?? 0;
      const existing = groupedMap.get(groupKey);

      if (existing) {
        existing.operationIds.push(op.id);
        existing.level = Math.max(existing.level, level);
        existing.sortOrder = Math.min(existing.sortOrder, op.sortOrder ?? 0);
        if (bomCode && !existing.bomItemCodes.includes(bomCode)) {
          existing.bomItemCodes.push(bomCode);
        }
        if (
          op.dueDate &&
          (!existing.dueDate || op.dueDate > existing.dueDate)
        ) {
          existing.dueDate = op.dueDate;
        }
      } else {
        groupedMap.set(groupKey, {
          key: groupKey,
          name: op.name,
          code: op.code,
          operationIds: [op.id],
          bomItemCodes: bomCode ? [bomCode] : [],
          dueDate: op.dueDate ?? null,
          sortOrder: op.sortOrder ?? 0,
          level,
        });
      }
    }

    // Hạn tăng dần (chưa có hạn xếp sau). `sortOrder` chỉ có nghĩa trong routing của một node nên
    // không so sánh được giữa các node: khi hạn bằng nhau thì đi theo cấp BOM, sản phẩm con sâu
    // nhất làm trước, thành phẩm (node FG: lắp ráp, đóng gói) làm sau cùng.
    const result = Array.from(groupedMap.values()).sort(
      (a, b) =>
        (a.dueDate?.getTime() ?? Infinity) -
          (b.dueDate?.getTime() ?? Infinity) ||
        b.level - a.level ||
        a.sortOrder - b.sortOrder,
    );

    return z.array(productionJobPlanOperationResSchema).parse(result);
  }

  /** Cập nhật hàng loạt hạn của các công đoạn trong Job — chỉ khi Job `IN_PROGRESS`. */
  async updateProductionJobOperationsPlan(
    jobId: string,
    body: UpdateProductionJobOperationsPlanReq,
  ): Promise<void> {
    const job = await this.ensureJobExists(jobId);

    this.ensureStatus(job.status, [ProductionJobStatus.IN_PROGRESS]);

    if (!body.operations?.length) {
      return;
    }

    const today = vnToday();

    await this.db.transaction(async (tx) => {
      for (const planOperation of body.operations) {
        const operationIds = planOperation.operationIds?.length
          ? planOperation.operationIds
          : planOperation.id
            ? [planOperation.id]
            : [];
        if (!operationIds.length) continue;

        const operations = await tx.query.productionJobOperations.findMany({
          columns: { dueDate: true },
          where: { productionJobId: jobId, id: { in: operationIds } },
        });
        if (operations.length !== operationIds.length) {
          throw new AppException(ErrorCode.E091, HttpStatus.NOT_FOUND);
        }

        // Form kế hoạch gửi lại cả lịch, gồm công đoạn đã trễ hạn: chỉ chặn quá khứ khi hạn đổi.
        const isChanged = operations.some(
          (operation) =>
            operation.dueDate?.getTime() !== planOperation.dueDate.getTime(),
        );
        if (isChanged && planOperation.dueDate < today) {
          throw new AppException(
            ErrorCode.E338,
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }

        await tx
          .update(productionJobOperations)
          .set({ dueDate: planOperation.dueDate })
          .where(
            and(
              inArray(productionJobOperations.id, operationIds),
              eq(productionJobOperations.productionJobId, jobId),
            ),
          );
      }
    });
  }

  /** Sắp `asc(createdAt)` như luồng trao đổi; khác `getProductionOrderLogs` (mới nhất trước). */
  async getProductionJobNotes(
    jobId: string,
    query: GetProductionJobNotesReq,
  ): Promise<OffsetPaginatedDto<ProductionJobNoteRes>> {
    await this.ensureJobExists(jobId);

    const [notes, [{ total }]] = await Promise.all([
      this.db.query.productionJobNotes.findMany({
        where: { productionJobId: jobId },
        with: { creatorBy: true },
        orderBy: { createdAt: 'asc' },
        limit: query.limit,
        offset: getOffset(query),
      }),
      this.db
        .select({ total: count() })
        .from(productionJobNotes)
        .where(eq(productionJobNotes.productionJobId, jobId)),
    ]);

    return new OffsetPaginatedDto(
      z.array(productionJobNoteResSchema).parse(notes),
      new OffsetPaginationDto(total, query),
    );
  }

  async getProductionJobLogs(
    jobId: string,
    query: GetProductionJobLogsReq,
  ): Promise<OffsetPaginatedDto<ProductionJobLogRes>> {
    await this.ensureJobExists(jobId);

    const [logs, [{ total }]] = await Promise.all([
      this.db.query.productionJobLogs.findMany({
        where: { productionJobId: jobId },
        with: { performerBy: true },
        orderBy: { createdAt: 'desc' },
        limit: query.limit,
        offset: getOffset(query),
      }),
      this.db
        .select({ total: count() })
        .from(productionJobLogs)
        .where(eq(productionJobLogs.productionJobId, jobId)),
    ]);

    return new OffsetPaginatedDto(
      z.array(productionJobLogResSchema).parse(logs),
      new OffsetPaginationDto(total, query),
    );
  }

  /**
   * Sinh Job cho một LSX: 1 Job mỗi item FG trong `quantityByItem`, trạng thái `PENDING`, kèm
   * snapshot BOM/công đoạn/vật tư (`createJobSnapshot`) trong cùng `tx`. Chỉ gọi từ transaction
   * duyệt LSX (`ProductionOrdersService`) hoặc tạo LSX phụ của NCR (`NcrsService`).
   */
  async createJobs(
    tx: DbTransaction,
    productionOrder: { id: string; code: string; ncrId?: string },
    quantityByItem: Map<string, number>,
    userId: string,
    snapshotOptions?: SnapshotOptions,
  ): Promise<void> {
    if (!quantityByItem.size) {
      return;
    }

    const itemIds = [...quantityByItem.keys()];
    // Job gộp nhiều dòng LSX cùng sản phẩm nên NG% hiệu lực = Σ NG / Σ SL (NG theo SL cố định
    // đổi ra số cái, theo % thì SL × %); LSX phụ của NCR không có dòng nên về 0.
    const ngPercents = await tx
      .select({
        itemId: productionOrderItems.itemId,
        ngPercent:
          sql`least(100, round(sum(coalesce(${productionOrderItems.ngQuantity}, ${productionOrderItems.quantity} * ${productionOrderItems.ngPercent} / 100)) * 100 / sum(${productionOrderItems.quantity}), 4))`.mapWith(
            Number,
          ),
      })
      .from(productionOrderItems)
      .where(
        and(
          eq(productionOrderItems.productionOrderId, productionOrder.id),
          gt(productionOrderItems.quantity, 0),
        ),
      )
      .groupBy(productionOrderItems.itemId);
    const effectiveNgPercentByItem = new Map(
      ngPercents.map(({ itemId, ngPercent }) => [itemId, ngPercent]),
    );
    const jobRows = await tx
      .insert(productionJobs)
      .values(
        itemIds.map((itemId, index) => ({
          code: this.buildJobCode(productionOrder.code, index),
          productionOrderId: productionOrder.id,
          itemId,
          itemRevision: sql`(select ${items.revision} from ${items} where ${items.id} = ${itemId})`,
          quantity: quantityByItem.get(itemId)!,
          ngPercent: effectiveNgPercentByItem.get(itemId) ?? 0,
          // Job sửa chữa / làm mới cụm của NCR giữ luật cũ: NG đã tính ở Job gốc.
          usesNgThreshold: !snapshotOptions,
          // JOB làm lại từ NCR không bị chặn theo vật tư đã lãnh.
          requiresSupplyIssue: !productionOrder.ncrId,
        })),
      )
      .returning({
        id: productionJobs.id,
        itemId: productionJobs.itemId,
        quantity: productionJobs.quantity,
        ngPercent: productionJobs.ngPercent,
      });

    for (const job of jobRows) {
      await createJobSnapshot(tx, job, snapshotOptions);
    }

    await tx.insert(productionJobLogs).values(
      jobRows.map((job) => ({
        productionJobId: job.id,
        action: ProductionJobLogAction.CREATED,
        content: `Tạo Job từ LSX đã duyệt (SL kế hoạch ${quantityByItem.get(job.itemId)!})`,
        performedBy: userId,
      })),
    );
  }

  /** Chụp lại BOM/công đoạn/vật tư từ sản phẩm gốc, ghi đè chỉnh sửa — chỉ khi `PENDING`. */
  async reloadSnapshot(jobId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const job = await this.getProductionJobForUpdate(tx, jobId);
      this.ensureStatus(job.status, [ProductionJobStatus.PENDING]);

      // Job của LSX phụ NCR chỉ làm một phần quy trình; tải lại sẽ dựng lại cả quy trình.
      const [productionOrder] = await tx
        .select({ ncrAction: productionOrders.ncrAction })
        .from(productionOrders)
        .where(eq(productionOrders.id, job.productionOrderId));
      if (productionOrder?.ncrAction) {
        throw new AppException(ErrorCode.E087, HttpStatus.CONFLICT);
      }

      await clearJobSnapshot(tx, jobId);
      await createJobSnapshot(tx, job);
      await tx
        .update(productionJobs)
        .set({
          itemRevision: sql`(select ${items.revision} from ${items} where ${items.id} = ${job.itemId})`,
        })
        .where(eq(productionJobs.id, jobId));
    });
  }

  /**
   * Thêm/sửa/xoá vật tư riêng của Job — chỉ khi `PENDING` (`E087`), không đụng sản phẩm gốc. Khoá
   * hàng Job để không chồng với `startJob`/`reloadSnapshot`. Sau snapshot, `production_job_issues`
   * là nguồn duy nhất cho nhu cầu vật tư (tab BOM, đề xuất mua, phiếu lãnh); cây
   * `production_job_bom_items` chỉ phục vụ công đoạn nên có thể lệch.
   */
  async addIssues(
    jobId: string,
    body: CreateProductionJobIssuesReq,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lockPendingJob(tx, jobId);
      await addJobIssues(tx, { jobId, lines: body.items, userId });
    });
  }

  async updateIssue(
    jobId: string,
    issueId: string,
    body: UpdateProductionJobIssueReq,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lockPendingJob(tx, jobId);
      await updateJobIssue(tx, { jobId, issueId, ...body, userId });
    });
  }

  async removeIssue(
    jobId: string,
    issueId: string,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.lockPendingJob(tx, jobId);
      await removeJobIssue(tx, { jobId, issueId, userId });
    });
  }

  /** Đổi nguồn mua / khách cấp của một node vật tư — chỉ Job `PENDING`. */
  async updateBomNodeSuppliedBy(
    jobId: string,
    nodeId: string,
    body: UpdateProductionJobSuppliedByReq,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const job = await this.lockPendingJob(tx, jobId);
      await updateJobNodeSuppliedBy(tx, {
        job,
        nodeId,
        suppliedBy: body.suppliedBy,
        userId,
      });
    });
  }

  private async lockPendingJob(tx: DbTransaction, jobId: string) {
    const job = await this.getProductionJobForUpdate(tx, jobId);
    this.ensureStatus(job.status, [ProductionJobStatus.PENDING]);

    return job;
  }

  /**
   * `PENDING` → `IN_PROGRESS` (`E087` nếu không). Dùng snapshot đang có của Job, chỉ chụp bù khi
   * `snapshotLoadedAt` null (Job cũ). Cùng transaction: vật tư thiếu tồn sinh một đề xuất mua cho
   * đúng phần thiếu (`PurchaseRequestsService.createShortageRequest`); không thiếu thì không tạo.
   * Trình tự đầy đủ: `docs/CODEMAPS/production.md`.
   */
  async startJob(jobId: string, userId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      // Tính thiếu đọc nhu cầu của mọi Job đã start, mà Job vừa start chỉ hiện ra sau khi commit —
      // hai Job start song song sẽ cùng thấy đủ tồn và không ai sinh đề xuất mua. Khoá mức hệ thống
      // (nhu cầu là tài nguyên dùng chung giữa các Job) để các lần start xếp hàng; khoá tự nhả khi
      // commit/rollback. Luôn lấy trước khoá hàng Job để mọi đường vào cùng thứ tự, không deadlock.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('production-job-start'))`,
      );

      const job = await this.getProductionJobForUpdate(tx, jobId);
      this.ensureStatus(job.status, [ProductionJobStatus.PENDING]);

      if (!job.snapshotLoadedAt) {
        await createJobSnapshot(tx, job);
      }
      await this.ensureSnapshotHasOperations(tx, jobId);

      const shortageItems = await this.getShortageItems(tx, jobId);

      await tx
        .update(productionJobs)
        .set({
          status: ProductionJobStatus.IN_PROGRESS,
          startedBy: userId,
          startedAt: new Date(),
        })
        .where(eq(productionJobs.id, jobId));

      await tx.insert(productionJobLogs).values({
        productionJobId: jobId,
        action: ProductionJobLogAction.STARTED,
        content: shortageItems.length
          ? `Xác nhận kế hoạch — sinh đề xuất mua ${shortageItems.length} vật tư thiếu`
          : 'Xác nhận kế hoạch',
        performedBy: userId,
      });

      if (!shortageItems.length) {
        return;
      }

      await this.purchaseRequestsService.createShortageRequest(tx, {
        departmentId: await this.usersService.getUserDepartmentId(tx, userId),
        productionOrderId: job.productionOrderId,
        productionJobId: jobId,
        createdBy: userId,
        items: shortageItems,
      });
    });
  }

  /**
   * Mỗi dòng BOM phải thuộc một công đoạn (Chuyển đổi BOM #7), nếu không thì không có nơi lãnh vật
   * tư hay báo sản lượng. Xét trên bản chụp của Job: sửa sản phẩm rồi `reloadSnapshot`.
   *
   * Rules:
   * - Sản phẩm của Job chặn khi không có node `FG` (sản phẩm không có công đoạn) hoặc còn dòng gốc
   *   chưa gán công đoạn; sản phẩm lồng chặn khi node `PRODUCT` không có công đoạn hoặc còn dòng con
   *   chưa gán.
   * - Job chụp trước VĐ05 (còn node `COMPONENT`) chạy luật cũ, không xét (D13).
   * - Job làm lại từ NCR (`REWORK`) cố ý chỉ giữ vài công đoạn, không xét.
   * - `E375`, `details` liệt kê mã kèm revision như `E373`.
   */
  private async ensureSnapshotHasOperations(
    tx: DbTransaction,
    jobId: string,
  ): Promise<void> {
    const node = productionJobBomItems;
    const productsWithoutOperations = await tx
      .select({ label: sql<string>`${items.code} || ' ' || ${items.revision}` })
      .from(items)
      .where(
        sql`${items.id} in (
          select ${productionJobs.itemId} from ${productionJobs}
          where ${productionJobs.id} = ${jobId}
            and (
              not exists (select 1 from ${node} where ${node.productionJobId} = ${jobId} and ${node.itemType} = ${ProductionJobBomItemType.FG})
              or exists (select 1 from ${node} where ${node.productionJobId} = ${jobId} and ${node.parentId} is null and ${node.itemType} <> ${ProductionJobBomItemType.FG} and ${node.productionJobOperationId} is null)
            )
          union
          select parent_node.item_id from ${node} parent_node
          where parent_node.production_job_id = ${jobId}
            and parent_node.item_type = ${ProductionJobBomItemType.PRODUCT}
            and (
              not exists (select 1 from ${productionJobOperations} where ${productionJobOperations.productionJobBomItemId} = parent_node.id)
              or exists (select 1 from ${node} where ${node.parentId} = parent_node.id and ${node.productionJobOperationId} is null)
            )
        ) and not exists (select 1 from ${node} where ${node.productionJobId} = ${jobId} and ${node.itemType} = ${ProductionJobBomItemType.COMPONENT})
          and not exists (
            select 1 from ${productionJobs}
            join ${productionOrders} on ${productionOrders.id} = ${productionJobs.productionOrderId}
            where ${productionJobs.id} = ${jobId} and ${productionOrders.ncrAction} = ${ProductionOrderNcrAction.REWORK}
          )`,
      )
      .orderBy(items.code, items.revision);

    if (productsWithoutOperations.length) {
      throw new AppException(ErrorCode.E375, HttpStatus.CONFLICT, undefined, [
        {
          property: 'products',
          code: ErrorCode.E375,
          message: productsWithoutOperations
            .map((product) => product.label)
            .join(', '),
        },
      ]);
    }
  }

  /**
   * Vật tư thiếu của Job lúc start: phần công ty lo (`requiredQty` trừ phần khách cấp) trừ tồn
   * **khả dụng**, chỉ giữ phần dương.
   *
   * Rules:
   * - Tồn khả dụng = tồn thực tế − phiếu lãnh đã duyệt giữ chỗ − nhu cầu các Job khác (không tính
   *   chính Job này); trừ tồn thực tế sẽ bỏ sót vật tư đã bị giữ chỗ.
   * - Node `suppliedBy = PARTNER` không mua (khách cấp), nhưng vẫn nằm trong nhu cầu lãnh.
   * - Dòng `itemId = NULL` (vật tư bị xoá sau khi snapshot) bị bỏ qua vì
   *   `purchase_request_items.itemId` là `NOT NULL`.
   */
  private async getShortageItems(
    tx: DbTransaction,
    jobId: string,
  ): Promise<PurchaseRequestShortageItem[]> {
    const jobIssues = await tx
      .select({
        itemId: productionJobIssues.itemId,
        requiredQty: productionJobIssues.requiredQty,
      })
      .from(productionJobIssues)
      .where(eq(productionJobIssues.productionJobId, jobId));

    const itemIds = jobIssues
      .map((row) => row.itemId)
      .filter((id): id is string => id !== null);

    if (!itemIds.length) {
      return [];
    }

    // Tồn khả dụng của từng vật tư NGAY TRƯỚC Job này (`excludeJobId` loại nhu cầu của chính Job,
    // vốn đã nằm trong `production_job_issues`). Âm nghĩa là đã bị Job/phiếu lãnh khác giữ chỗ quá
    // mức: coi như còn 0 và phải mua đủ nhu cầu.
    const availableByItem = await getAvailableQuantities(tx, {
      itemIds,
      excludeJobId: jobId,
    });

    // Phần khách cấp không mua. Một vật tư có thể vừa mua vừa khách cấp ở các node khác nhau.
    const partnerSupplies = await tx
      .select({
        itemId: productionJobBomItems.itemId,
        quantity:
          sql<number>`sum(${productionJobBomItems.plannedQuantity})`.mapWith(
            Number,
          ),
      })
      .from(productionJobBomItems)
      .where(
        and(
          eq(productionJobBomItems.productionJobId, jobId),
          eq(productionJobBomItems.itemType, ProductionJobBomItemType.SUPPLY),
          eq(productionJobBomItems.suppliedBy, SuppliedByParty.PARTNER),
        ),
      )
      .groupBy(productionJobBomItems.itemId);
    const partnerQtyByItem = new Map(
      partnerSupplies.map((supply) => [supply.itemId, supply.quantity]),
    );

    return jobIssues.flatMap((row) => {
      if (!row.itemId) {
        return [];
      }
      const purchasedQty = roundDecimal(
        row.requiredQty - (partnerQtyByItem.get(row.itemId) ?? 0),
        6,
      );
      const available = Math.max(availableByItem.get(row.itemId) ?? 0, 0);
      const shortage = purchasedQty - available;
      return shortage > 0
        ? [
            {
              itemId: row.itemId,
              quantity: shortage,
              fromStockQty: purchasedQty - shortage,
            },
          ]
        : [];
    });
  }

  /** Khoá hàng (`FOR UPDATE`): chặn start song song và start/sửa vật tư song song với tải lại. */
  private async getProductionJobForUpdate(
    tx: DbTransaction,
    jobId: string,
  ): Promise<{
    id: string;
    status: ProductionJobStatus;
    quantity: number;
    itemId: string;
    ngPercent: number;
    productionOrderId: string;
    snapshotLoadedAt: Date | null;
  }> {
    const [job] = await tx
      .select({
        id: productionJobs.id,
        snapshotLoadedAt: productionJobs.snapshotLoadedAt,
        status: productionJobs.status,
        quantity: productionJobs.quantity,
        itemId: productionJobs.itemId,
        ngPercent: productionJobs.ngPercent,
        productionOrderId: productionJobs.productionOrderId,
      })
      .from(productionJobs)
      .where(eq(productionJobs.id, jobId))
      .for('update');

    if (!job) {
      throw new AppException(ErrorCode.E082, HttpStatus.NOT_FOUND);
    }

    return job;
  }

  private async ensureJobExists(jobId: string): Promise<{
    id: string;
    status: ProductionJobStatus;
    quantity: number;
    ngPercent: number;
    usesNgThreshold: boolean;
    itemId: string;
    productionOrderId: string;
  }> {
    const job = await this.db.query.productionJobs.findFirst({
      columns: {
        id: true,
        status: true,
        quantity: true,
        ngPercent: true,
        usesNgThreshold: true,
        itemId: true,
        productionOrderId: true,
      },
      where: { id: jobId },
    });

    if (!job) {
      throw new AppException(ErrorCode.E082, HttpStatus.NOT_FOUND);
    }

    return job;
  }

  /** Điều kiện lọc chung của danh sách Job và thống kê. Câu query gọi nó phải join sẵn
   * `productionOrders`, `orders`, `items`. */
  private buildProductionJobFilter(
    filters: GetProductionJobStatsReq,
  ): SQL | undefined {
    const keyword = filters.q ? containsPattern(filters.q) : undefined;
    return and(
      filters.orderId ? eq(orders.id, filters.orderId) : undefined,
      filters.itemId ? eq(productionJobs.itemId, filters.itemId) : undefined,
      filters.partnerId ? eq(orders.partnerId, filters.partnerId) : undefined,
      filters.startDate ? gte(orders.dueDate, filters.startDate) : undefined,
      filters.endDate ? lte(orders.dueDate, filters.endDate) : undefined,
      keyword
        ? or(
            unaccentILike(productionJobs.code, keyword),
            unaccentILike(productionOrders.code, keyword),
            unaccentILike(orders.code, keyword),
            unaccentILike(orders.buyerPoNo, keyword),
            unaccentILike(items.code, keyword),
            unaccentILike(productionJobs.itemRevision, keyword),
            unaccentILike(items.name, keyword),
          )
        : undefined,
    );
  }

  private ensureStatus(
    current: ProductionJobStatus,
    allowed: ProductionJobStatus[],
  ): void {
    if (!allowed.includes(current)) {
      throw new AppException(ErrorCode.E087, HttpStatus.CONFLICT);
    }
  }

  /**
   * Mã Job `xx-yyyyy-zzz`: `xx` 2 số cuối của năm (giờ VN) lúc sinh Job, `yyyyy` số trong mã LSX
   * (`LSX0011` → `00011`), `zzz` thứ tự Job trong LSX. Không cần bộ đếm vì Job của một LSX luôn
   * sinh trọn trong một lượt `createJobs`.
   */
  private buildJobCode(lsxCode: string, index: number): string {
    const year = String(vnToday().getUTCFullYear() % 100).padStart(2, '0');
    const lsxNumber = lsxCode.replace(/\D/g, '').padStart(5, '0');

    return `${year}-${lsxNumber}-${String(index + 1).padStart(3, '0')}`;
  }
}
