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
  getAllowedNgQuantity,
  getAllowedNgQuantityByPercent,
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

@Injectable()
export class ProductionJobsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly purchaseRequestsService: PurchaseRequestsService,
    private readonly usersService: UsersService,
    private readonly pdfRendererService: PdfRendererService,
  ) {}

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

    const issued = issuedQuantityByJobItemSubquery(this.db);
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

    const jobOperationNameById = new Map(
      jobOperations.map((operation) => [operation.id, operation.name]),
    );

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

    const inputQuantities = job.usesNgThreshold
      ? await getOperationInputQuantities(this.db, job.id)
      : null;

    const hasOpenPartOperations = bomItems.some(
      (bomItem) =>
        bomItem.itemType !== ProductionJobBomItemType.FG &&
        (operationsByBomItemId.get(bomItem.id) ?? []).some(
          (operation) => !operation.completedDate,
        ),
    );

    const groups = bomItems
      .map((bomItem) => {
        const isAssemblyBlocked =
          !job.usesNgThreshold &&
          bomItem.itemType === ProductionJobBomItemType.FG &&
          hasOpenPartOperations;
        const nodeOperations = operationsByBomItemId.get(bomItem.id) ?? [];
        let allowedNgQuantity = getAllowedNgQuantity(
          ngAllowance,
          bomItem.plannedQuantity,
        );
        if (job.usesNgThreshold) {
          allowedNgQuantity = getAllowedNgQuantityByPercent(
            job.ngPercent,
            bomItem.plannedQuantity,
          );
        }
        const nodeNgQuantity = roundDecimal(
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
            allowedRejectedQuantity: allowedNgQuantity,
            isRejectedOverAllowance:
              allowedNgQuantity !== null &&
              (job.usesNgThreshold
                ? operation.rejectedQuantity > 0 &&
                  nodeNgQuantity > allowedNgQuantity
                : roundDecimal(operation.rejectedQuantity) > allowedNgQuantity),
            nextOperationName: operation.successorId
              ? (jobOperationNameById.get(operation.successorId) ?? null)
              : null,
            isReady: isReady(operation),
            isAssemblyBlocked,
          }));

        return { ...bomItem, operations };
      })
      .filter((bomItem) => bomItem.operations.length > 0);

    return z.array(productionJobBomItemResSchema).parse(groups);
  }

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

    const result = Array.from(groupedMap.values()).sort(
      (a, b) =>
        (a.dueDate?.getTime() ?? Infinity) -
          (b.dueDate?.getTime() ?? Infinity) ||
        b.level - a.level ||
        a.sortOrder - b.sortOrder,
    );

    return z.array(productionJobPlanOperationResSchema).parse(result);
  }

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
          usesNgThreshold: !snapshotOptions,
          requiresSupplyIssue: !productionOrder.ncrId,
        })),
      )
      .returning({
        id: productionJobs.id,
        itemId: productionJobs.itemId,
        quantity: productionJobs.quantity,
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

  async reloadSnapshot(jobId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const job = await this.getProductionJobForUpdate(tx, jobId);
      this.ensureStatus(job.status, [ProductionJobStatus.PENDING]);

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

  async startJob(jobId: string, userId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('production-job-start'))`,
      );

      const job = await this.getProductionJobForUpdate(tx, jobId);
      this.ensureStatus(job.status, [ProductionJobStatus.PENDING]);

      if (!job.snapshotLoadedAt) {
        await createJobSnapshot(tx, job);
      }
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

    const availableByItem = await getAvailableQuantities(tx, {
      itemIds,
      excludeJobId: jobId,
    });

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

  private async getProductionJobForUpdate(
    tx: DbTransaction,
    jobId: string,
  ): Promise<{
    id: string;
    status: ProductionJobStatus;
    quantity: number;
    itemId: string;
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

  private buildJobCode(lsxCode: string, index: number): string {
    const year = String(vnToday().getUTCFullYear() % 100).padStart(2, '0');
    const lsxNumber = lsxCode.replace(/\D/g, '').padStart(5, '0');

    return `${year}-${lsxNumber}-${String(index + 1).padStart(3, '0')}`;
  }
}
