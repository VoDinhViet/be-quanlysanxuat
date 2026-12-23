import { isOverduePurchaseOrder } from '../purchase-orders/purchase-orders.predicate.js';
import { orderReceivedQuantitySubquery } from '../purchase-orders/purchase-order-received-quantity.query.js';
import { orderAggregateSubquery } from '../purchase-orders/purchase-orders.query.js';
import { Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  sql,
} from 'drizzle-orm';
import type { Column, SQL } from 'drizzle-orm';

import { buildXlsxBuffer, XLSX_MIME } from '../../common/utils/excel.js';
import {
  exclusiveEndOfDay,
  getFileTimestamp,
  startOfVnDay,
  vnTimestamp,
} from '../../common/utils/time.js';
import {
  PermissionCode,
  SUPER_PERMISSION,
} from '../../constants/permission.constant.js';
import type { Database } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  InventoryIssueType,
  inventoryIssues,
  inventoryReceipts,
  paymentRequests,
  PaymentRequestStatus,
  InventoryRequisitionStatus,
  inventoryRequisitions,
  IqcResult,
  ncrs,
  NcrStatus,
  orders,
  OrderStatus,
  outboundOrders,
  OutboundOrderStatus,
  outsourcingOrders,
  OutsourcingOrderStatus,
  ProductionJobStatus,
  productionJobs,
  ProductionOrderStatus,
  productionOrders,
  purchaseOrders,
  PurchaseOrderStatus,
  purchaseQuotations,
  PurchaseQuotationStatus,
  purchaseRequestItems,
  purchaseRequests,
  PurchaseRequestStatus,
  QualityInspectionStatus,
  QualityInspectionType,
  ReceiptStockKind,
  qualityInspectionResults,
  qualityInspections,
  supplierReturns,
  suppliers,
} from '../../database/schemas/index.js';
import { PermissionsService } from '../auth/permissions.service.js';
import { RUNNING_ORDER_STATUSES } from '../orders/orders.query.js';
import { quotedQuantitySubquery } from '../purchase-ledger/purchase-ledger.query.js';
import type { GetProductionProgressReq } from './schemas/get-production-progress.req.schema.js';
import type { JwtPayloadType } from '../auth/types/jwt-payload.type.js';
import { OperationAccessService } from '../operations/operation-access.service.js';
import { ProductionExecutionService } from '../production-execution/production-execution.service.js';
import { getNgSummaryExportColumns } from './ng-summary.export.js';
import { getNgSummary } from './ng-summary.query.js';
import type { GetNgSummaryReq } from './schemas/get-ng-summary.req.schema.js';
import type { GetReportStatsReq } from './schemas/get-report-stats.req.schema.js';
import type { NgSummaryRes } from './schemas/ng-summary.res.schema.js';
import { z } from 'zod';
import {
  jobDueDateResSchema,
  type JobDueDateRes,
} from './schemas/job-due-date.res.schema.js';
import {
  outsourcingOrderDueDateResSchema,
  type OutsourcingOrderDueDateRes,
} from './schemas/outsourcing-order-due-date.res.schema.js';
import {
  pendingApprovalsResSchema,
  type PendingApprovalsRes,
} from './schemas/pending-approvals.res.schema.js';
import {
  productionProgressResSchema,
  type ProductionProgressRes,
} from './schemas/production-progress.res.schema.js';
import {
  qcPassRateResSchema,
  type QcPassRateRes,
} from './schemas/qc-pass-rate.res.schema.js';
import {
  reportAlertsResSchema,
  type ReportAlertsRes,
} from './schemas/report-alerts.res.schema.js';
import {
  reportStatsResSchema,
  type ReportStatsRes,
} from './schemas/report-stats.res.schema.js';

type ReportDateRange = { startDate?: Date; endDate?: Date };

function timestampRangeFilter<TColumn extends Column>(
  column: TColumn,
  range: ReportDateRange,
): SQL | undefined {
  return and(
    range.startDate ? gte(column, startOfVnDay(range.startDate)) : undefined,
    range.endDate ? lt(column, exclusiveEndOfDay(range.endDate)) : undefined,
  );
}

function dateRangeFilter<TColumn extends Column>(
  column: TColumn,
  range: ReportDateRange,
): SQL | undefined {
  return and(
    range.startDate ? gte(column, range.startDate) : undefined,
    range.endDate ? lte(column, range.endDate) : undefined,
  );
}

const VN_TODAY = sql`(now() at time zone 'Asia/Ho_Chi_Minh')::date`;

function withinDaysFromToday<TColumn extends Column>(
  column: TColumn,
  days: number,
): SQL {
  return and(
    gte(column, VN_TODAY),
    lt(column, sql`${VN_TODAY} + ${days}::int`),
  )!;
}

const JOB_DUE_DATE_PASSED = and(
  isNull(orders.deletedAt),
  ne(productionJobs.status, ProductionJobStatus.COMPLETED),
  lt(orders.dueDate, VN_TODAY),
)!;

@Injectable()
export class ReportsService {
  private static readonly UPCOMING_DUE_DAYS = 3;
  private static readonly UPCOMING_DELIVERY_DAYS = 3;
  private static readonly JOB_DUE_DATE_LIMIT = 5;
  private static readonly OUTSOURCING_ORDER_DUE_DATE_LIMIT = 5;
  private static readonly QC_PASS_RATE_WINDOW_DAYS = 7;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly permissionsService: PermissionsService,
    private readonly operationAccess: OperationAccessService,
    private readonly productionExecutionService: ProductionExecutionService,
  ) {}

  getNgSummary(query: GetNgSummaryReq): Promise<NgSummaryRes> {
    return getNgSummary(this.db, query);
  }

  async exportNgSummary(query: GetNgSummaryReq): Promise<StreamableFile> {
    const { groups, totals } = await getNgSummary(this.db, query);

    const buffer = await buildXlsxBuffer(
      'Báo cáo hàng NG',
      getNgSummaryExportColumns(query.groupBy),
      [...groups, { key: '', label: 'Tổng', ...totals }],
    );

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="bao-cao-ng-${getFileTimestamp()}.xlsx"`,
    });
  }

  async getStats(query: GetReportStatsReq): Promise<ReportStatsRes> {
    const [ordersStats, jobsStats, qcStats] = await Promise.all([
      this.getOrdersStats(query),
      this.getJobsStats(query),
      this.getQcStats(query),
    ]);

    return reportStatsResSchema.parse({
      ...ordersStats,
      ...jobsStats,
      ...qcStats,
    });
  }

  async getAlerts(): Promise<ReportAlertsRes> {
    const [jobDueDate, outsourcingOrderDueDate, upcomingDeliveries] =
      await Promise.all([
        this.getJobDueDateCount(),
        this.getOutsourcingOrderDueDateCount(),
        this.getUpcomingDeliveriesCount(),
      ]);

    return reportAlertsResSchema.parse({
      jobDueDate,
      outsourcingOrderDueDate,
      upcomingDeliveries,
    });
  }

  async getJobDueDate(): Promise<JobDueDateRes[]> {
    const rows = await this.db
      .select({
        id: productionJobs.id,
        code: productionJobs.code,
        orderCode: orders.code,
        dueDate: orders.dueDate,
        status: productionJobs.status,
      })
      .from(productionJobs)
      .innerJoin(
        productionOrders,
        eq(productionJobs.productionOrderId, productionOrders.id),
      )
      .innerJoin(orders, eq(productionOrders.orderId, orders.id))
      .where(JOB_DUE_DATE_PASSED)
      .orderBy(asc(orders.dueDate))
      .limit(ReportsService.JOB_DUE_DATE_LIMIT);

    return z.array(jobDueDateResSchema).parse(rows);
  }

  async getOutsourcingOrderDueDate(): Promise<OutsourcingOrderDueDateRes[]> {
    const rows = await this.db
      .select({
        id: outsourcingOrders.id,
        code: outsourcingOrders.code,
        supplierName: suppliers.name,
        expectedReturnDate: outsourcingOrders.expectedReturnDate,
      })
      .from(outsourcingOrders)
      .innerJoin(suppliers, eq(suppliers.id, outsourcingOrders.supplierId))
      .where(this.outsourcingOrderDuePassed())
      .orderBy(asc(outsourcingOrders.expectedReturnDate))
      .limit(ReportsService.OUTSOURCING_ORDER_DUE_DATE_LIMIT);

    return z.array(outsourcingOrderDueDateResSchema).parse(rows);
  }

  async getQcPassRate(): Promise<QcPassRateRes[]> {
    const inspectionDay = sql`${vnTimestamp(qualityInspectionResults.createdAt)}::date`;
    const windowStart = sql`${VN_TODAY} - ${ReportsService.QC_PASS_RATE_WINDOW_DAYS - 1}::int`;

    const rows = await this.db
      .select({
        date: sql<Date>`d.day::date`,
        iqcPassRate: sql<number | null>`
          round(
            100.0 * count(*) filter (where ${qualityInspectionResults.inspectionType} = ${QualityInspectionType.IQC} and ${qualityInspectionResults.decision} = ${IqcResult.PASS})
            / nullif(count(*) filter (where ${qualityInspectionResults.inspectionType} = ${QualityInspectionType.IQC}), 0)
          )
        `,
        oqcPassRate: sql<number | null>`
          round(
            100.0 * count(*) filter (where ${qualityInspectionResults.inspectionType} = ${QualityInspectionType.OQC} and ${qualityInspectionResults.decision} = ${IqcResult.PASS})
            / nullif(count(*) filter (where ${qualityInspectionResults.inspectionType} = ${QualityInspectionType.OQC}), 0)
          )
        `,
      })
      .from(
        sql`generate_series(${windowStart}, ${VN_TODAY}, interval '1 day') as d(day)`,
      )
      .leftJoin(qualityInspectionResults, sql`${inspectionDay} = d.day::date`)
      .groupBy(sql`d.day`)
      .orderBy(sql`d.day`);

    return z.array(qcPassRateResSchema).parse(rows);
  }

  async getProductionProgress(
    query: GetProductionProgressReq,
  ): Promise<ProductionProgressRes> {
    const [row] = await this.db
      .select({
        total: sql<number>`count(*)`.mapWith(Number),
        pending: sql<number>`
          count(*) filter (where ${productionJobs.status} = ${ProductionJobStatus.PENDING})
        `.mapWith(Number),
        inProgress: sql<number>`
          count(*) filter (where ${productionJobs.status} = ${ProductionJobStatus.IN_PROGRESS})
        `.mapWith(Number),
        suspended: sql<number>`
          count(*) filter (where ${productionJobs.status} = ${ProductionJobStatus.SUSPENDED})
        `.mapWith(Number),
        waitingQc: sql<number>`
          count(*) filter (where ${productionJobs.status} = ${ProductionJobStatus.WAITING_QC})
        `.mapWith(Number),
        waitingDelivery: sql<number>`
          count(*) filter (where ${productionJobs.status} = ${ProductionJobStatus.WAITING_DELIVERY})
        `.mapWith(Number),
        completed: sql<number>`
          count(*) filter (where ${productionJobs.status} = ${ProductionJobStatus.COMPLETED})
        `.mapWith(Number),
      })
      .from(productionJobs)
      .innerJoin(
        productionOrders,
        eq(productionOrders.id, productionJobs.productionOrderId),
      )
      .innerJoin(orders, eq(orders.id, productionOrders.orderId))
      .where(
        and(isNull(orders.deletedAt), dateRangeFilter(orders.dueDate, query)),
      );

    const countByStatus: Record<ProductionJobStatus, number> = {
      [ProductionJobStatus.PENDING]: row.pending,
      [ProductionJobStatus.IN_PROGRESS]: row.inProgress,
      [ProductionJobStatus.SUSPENDED]: row.suspended,
      [ProductionJobStatus.WAITING_QC]: row.waitingQc,
      [ProductionJobStatus.WAITING_DELIVERY]: row.waitingDelivery,
      [ProductionJobStatus.COMPLETED]: row.completed,
    };
    const breakdown = Object.values(ProductionJobStatus).map((status) => {
      const count = countByStatus[status];
      return {
        status,
        count,
        percent:
          row.total === 0 ? 0 : Math.round((count / row.total) * 1000) / 10,
      };
    });

    return productionProgressResSchema.parse({ total: row.total, breakdown });
  }

  private async getOrdersStats(query: GetReportStatsReq) {
    const isFiltered = Boolean(query.startDate || query.endDate);

    const running = and(
      inArray(orders.status, RUNNING_ORDER_STATUSES),
      timestampRangeFilter(orders.approvedAt, query),
    )!;

    const dueDateInRange = dateRangeFilter(orders.dueDate, query);
    const dueDatePassed = and(
      running,
      dueDateInRange,
      lt(orders.dueDate, VN_TODAY),
    )!;
    const dueDatePassedAsOfYesterday = and(
      running,
      dueDateInRange,
      lt(orders.dueDate, sql`${VN_TODAY} - 1`),
    )!;
    const upcomingDue = isFiltered
      ? and(running, dueDateInRange, gte(orders.dueDate, VN_TODAY))!
      : and(
          running,
          withinDaysFromToday(orders.dueDate, ReportsService.UPCOMING_DUE_DAYS),
        )!;
    const runningAWeekAgo = and(
      running,
      lt(orders.approvedAt, sql`now() - interval '7 days'`),
    )!;

    const [row] = await this.db
      .select({
        runningOrders: sql<number>`count(*) filter (where ${running})`.mapWith(
          Number,
        ),
        runningOrdersTrendPercent: sql<number | null>`round(
          case when count(*) filter (where ${runningAWeekAgo}) = 0 then null
            else (count(*) filter (where ${running})::numeric - count(*) filter (where ${runningAWeekAgo})::numeric)
                 / count(*) filter (where ${runningAWeekAgo}) * 100
          end, 1)`,
        orderDueDate: sql<number>`
          count(*) filter (where ${dueDatePassed})
        `.mapWith(Number),
        orderDueDateTrendCount: sql<number>`
          count(*) filter (where ${dueDatePassed}) - count(*) filter (where ${dueDatePassedAsOfYesterday})
        `.mapWith(Number),
        upcomingDueOrders:
          sql<number>`count(*) filter (where ${upcomingDue})`.mapWith(Number),
      })
      .from(orders)
      .where(isNull(orders.deletedAt));

    if (!isFiltered) {
      return {
        ...row,
        upcomingDueWindowDays: ReportsService.UPCOMING_DUE_DAYS,
      };
    }

    return {
      ...row,
      runningOrdersTrendPercent: null,
      orderDueDateTrendCount: null,
      upcomingDueWindowDays: null,
    };
  }

  private async getJobsStats(query: GetReportStatsReq) {
    const isFiltered = Boolean(query.startDate || query.endDate);

    const jobRunning = and(
      inArray(productionJobs.status, [
        ProductionJobStatus.IN_PROGRESS,
        ProductionJobStatus.SUSPENDED,
      ]),
      timestampRangeFilter(productionJobs.startedAt, query),
    )!;
    const jobStartedWithin24h = gte(
      productionJobs.startedAt,
      sql`now() - interval '1 day'`,
    );

    const [row] = await this.db
      .select({
        runningJobs: sql<number>`count(*) filter (where ${jobRunning})`.mapWith(
          Number,
        ),
        runningJobsTrendCount:
          sql<number>`count(*) filter (where ${jobStartedWithin24h})`.mapWith(
            Number,
          ),
      })
      .from(productionJobs);

    return isFiltered ? { ...row, runningJobsTrendCount: null } : row;
  }

  private async getQcStats(query: GetReportStatsReq) {
    const isFiltered = Boolean(query.startDate || query.endDate);

    const createdInRange = timestampRangeFilter(
      qualityInspections.createdAt,
      query,
    );

    const waitingQc = and(
      eq(qualityInspections.inspectionType, QualityInspectionType.OQC),
      eq(qualityInspections.status, QualityInspectionStatus.DRAFT),
      createdInRange,
    )!;
    const waitingQcAsOfYesterday = and(
      waitingQc,
      lt(qualityInspections.createdAt, sql`now() - interval '1 day'`),
    )!;

    const [row] = await this.db
      .select({
        jobsWaitingQc: sql<number>`
          count(distinct ${qualityInspections.productionJobId}) filter (where ${waitingQc})
        `.mapWith(Number),
        jobsWaitingQcTrendCount: sql<number>`
          count(distinct ${qualityInspections.productionJobId}) filter (where ${waitingQc})
          - count(distinct ${qualityInspections.productionJobId}) filter (where ${waitingQcAsOfYesterday})
        `.mapWith(Number),
      })
      .from(qualityInspections);

    return isFiltered ? { ...row, jobsWaitingQcTrendCount: null } : row;
  }

  private async getJobDueDateCount(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(productionJobs)
      .innerJoin(
        productionOrders,
        eq(productionJobs.productionOrderId, productionOrders.id),
      )
      .innerJoin(orders, eq(productionOrders.orderId, orders.id))
      .where(JOB_DUE_DATE_PASSED);

    return row.count;
  }

  private outsourcingOrderDuePassed() {
    return and(
      inArray(outsourcingOrders.status, [
        OutsourcingOrderStatus.SENT,
        OutsourcingOrderStatus.PARTIAL,
      ]),
      lt(outsourcingOrders.expectedReturnDate, VN_TODAY),
    )!;
  }

  private async getOutsourcingOrderDueDateCount(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(outsourcingOrders)
      .where(this.outsourcingOrderDuePassed());

    return row.count;
  }

  private async getUpcomingDeliveriesCount(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(outboundOrders)
      .where(
        and(
          eq(outboundOrders.status, OutboundOrderStatus.PENDING_DELIVERY),
          withinDaysFromToday(
            outboundOrders.fulfillmentDate,
            ReportsService.UPCOMING_DELIVERY_DAYS,
          ),
        ),
      );

    return row.count;
  }

  async getPendingApprovals(
    payload: JwtPayloadType,
  ): Promise<PendingApprovalsRes> {
    const { sub: credentialId, userId } = payload;
    const granted =
      await this.permissionsService.getPermissionCodes(credentialId);
    const canApprove = (permission: PermissionCode) =>
      granted.includes(SUPER_PERMISSION) || granted.includes(permission);

    const [
      purchaseRequestsCount,
      purchaseRequestsToSubmitCount,
      purchaseQuotationsCount,
      purchaseQuotationsToQuoteCount,
      purchaseOrdersCount,
      ordersCount,
      productionOrdersCount,
      inventoryRequisitionsCount,
      outboundOrdersCount,
      inventoryReceiptsToPostCount,
      finishedGoodsReceiptsToPostCount,
      paymentRequestsToSubmitCount,
      paymentRequestsPendingCount,
      ncrsPendingCount,
      ncrsToProcessCount,
      outsourcingOrdersPendingCount,
      outsourcingOrdersToProcessCount,
      supplierReturnsToPostCount,
      inventoryIssuesToPostCount,
      salesIssuesToPostCount,
      iqcToInspectCount,
      oqcToInspectCount,
      productionOperationsWaitingCount,
      purchaseOrdersOverdueCount,
    ] = await Promise.all([
      canApprove('purchase-requests:approve')
        ? this.getPurchaseRequestsPendingCount()
        : 0,
      canApprove('purchase-requests:create')
        ? this.getPurchaseRequestsToSubmitCount(userId)
        : 0,
      canApprove('purchasing:approve')
        ? this.getPurchaseQuotationsPendingCount()
        : 0,
      canApprove('purchasing:create')
        ? this.getPurchaseQuotationsToQuoteCount()
        : 0,
      canApprove('purchasing:update')
        ? this.getPurchaseOrdersPendingCount()
        : 0,
      canApprove('orders:approve') ? this.getOrdersPendingCount() : 0,
      canApprove('production:approve')
        ? this.getProductionOrdersPendingCount()
        : 0,
      canApprove('inventory-requisitions:approve')
        ? this.getInventoryRequisitionsPendingCount()
        : 0,
      canApprove('outbound:approve') ? this.getOutboundOrdersPendingCount() : 0,
      this.getInventoryReceiptsToPostCount(ReceiptStockKind.MATERIAL),
      this.getInventoryReceiptsToPostCount(ReceiptStockKind.FINISHED_GOODS),
      this.getPaymentRequestsToSubmitCount(),
      this.getPaymentRequestsPendingCount(),
      canApprove('ncr:approve') ? this.getNcrsPendingCount() : 0,
      canApprove('ncr:update') ? this.getNcrsToProcessCount() : 0,
      canApprove('outsourcing:approve')
        ? this.getOutsourcingOrdersPendingCount()
        : 0,
      canApprove('outsourcing:update')
        ? this.getOutsourcingOrdersToProcessCount()
        : 0,
      this.getSupplierReturnsToPostCount(),
      this.getDraftInventoryIssueCount(false),
      this.getDraftInventoryIssueCount(true),
      this.getIqcToInspectCount(),
      this.getOqcToInspectCount(),
      this.getProductionOperationsWaitingCount(payload),
      canApprove('purchasing:update')
        ? this.getPurchaseOrdersOverdueCount()
        : 0,
    ]);

    return pendingApprovalsResSchema.parse({
      purchaseRequests: purchaseRequestsCount,
      purchaseRequestsToSubmit: purchaseRequestsToSubmitCount,
      purchaseQuotations: purchaseQuotationsCount,
      purchaseQuotationsToQuote: purchaseQuotationsToQuoteCount,
      purchaseOrders: purchaseOrdersCount,
      orders: ordersCount,
      productionOrders: productionOrdersCount,
      inventoryRequisitions: inventoryRequisitionsCount,
      outboundOrders: outboundOrdersCount,
      inventoryReceiptsToPost: inventoryReceiptsToPostCount,
      finishedGoodsReceiptsToPost: finishedGoodsReceiptsToPostCount,
      paymentRequestsToSubmit: paymentRequestsToSubmitCount,
      paymentRequestsPending: paymentRequestsPendingCount,
      ncrsPending: ncrsPendingCount,
      ncrsToProcess: ncrsToProcessCount,
      outsourcingOrdersPending: outsourcingOrdersPendingCount,
      outsourcingOrdersToProcess: outsourcingOrdersToProcessCount,
      supplierReturnsToPost: supplierReturnsToPostCount,
      inventoryIssuesToPost: inventoryIssuesToPostCount,
      salesIssuesToPost: salesIssuesToPostCount,
      iqcToInspect: iqcToInspectCount,
      oqcToInspect: oqcToInspectCount,
      productionOperationsWaiting: productionOperationsWaitingCount,
      purchaseOrdersOverdue: purchaseOrdersOverdueCount,
    });
  }

  private async getProductionOperationsWaitingCount(
    payload: JwtPayloadType,
  ): Promise<number> {
    const allowedOperationIds =
      await this.operationAccess.getAllowedOperationIds(payload);
    const waitingPartCountByOperationId =
      await this.productionExecutionService.getWaitingPartCountByOperationId(
        allowedOperationIds,
      );

    return [...waitingPartCountByOperationId.values()].reduce(
      (total, waitingPartCount) => total + waitingPartCount,
      0,
    );
  }

  private async getInventoryReceiptsToPostCount(
    stockKind: ReceiptStockKind,
  ): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(inventoryReceipts)
      .where(
        and(
          eq(inventoryReceipts.stockKind, stockKind),
          inArray(inventoryReceipts.status, [
            InventoryDocumentStatus.IQC_COMPLETED,
            InventoryDocumentStatus.PENDING_RECEIPT,
          ]),
        ),
      );

    return row.count;
  }

  private async getIqcToInspectCount(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(qualityInspections)
      .where(
        and(
          eq(qualityInspections.inspectionType, QualityInspectionType.IQC),
          inArray(qualityInspections.status, [
            QualityInspectionStatus.DRAFT,
            QualityInspectionStatus.PENDING,
          ]),
        ),
      );

    return row.count;
  }

  private async getOqcToInspectCount(): Promise<number> {
    const [oqcCount] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(qualityInspections)
      .where(
        and(
          eq(qualityInspections.inspectionType, QualityInspectionType.OQC),
          inArray(qualityInspections.status, [
            QualityInspectionStatus.DRAFT,
            QualityInspectionStatus.PENDING,
          ]),
        ),
      );

    return oqcCount.count;
  }

  private async getDraftInventoryIssueCount(isSales: boolean): Promise<number> {
    const [draftIssues] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(inventoryIssues)
      .where(
        and(
          eq(inventoryIssues.status, InventoryDocumentStatus.DRAFT),
          isSales
            ? eq(inventoryIssues.issueType, InventoryIssueType.SALES)
            : ne(inventoryIssues.issueType, InventoryIssueType.SALES),
        ),
      );

    return draftIssues.count;
  }

  private async getSupplierReturnsToPostCount(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(supplierReturns)
      .where(eq(supplierReturns.status, InventoryDocumentStatus.DRAFT));

    return row.count;
  }

  private async getPurchaseOrdersOverdueCount(): Promise<number> {
    const orderedAgg = orderAggregateSubquery(this.db);
    const receivedAgg = orderReceivedQuantitySubquery(this.db);
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(purchaseOrders)
      .innerJoin(orderedAgg, eq(orderedAgg.purchaseOrderId, purchaseOrders.id))
      .leftJoin(receivedAgg, eq(receivedAgg.purchaseOrderId, purchaseOrders.id))
      .where(
        isOverduePurchaseOrder(
          orderedAgg.orderedQuantity,
          sql`coalesce(${receivedAgg.receivedQuantity}, 0)`,
        ),
      );

    return count;
  }

  private async getPaymentRequestsToSubmitCount(): Promise<number> {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(paymentRequests)
      .where(
        inArray(paymentRequests.status, [
          PaymentRequestStatus.DRAFT,
          PaymentRequestStatus.REJECTED,
        ]),
      );

    return count;
  }

  private async getPaymentRequestsPendingCount(): Promise<number> {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(paymentRequests)
      .where(eq(paymentRequests.status, PaymentRequestStatus.PENDING));

    return count;
  }

  private async getNcrsPendingCount(): Promise<number> {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(ncrs)
      .where(eq(ncrs.status, NcrStatus.PENDING_APPROVAL));

    return count;
  }

  private async getNcrsToProcessCount(): Promise<number> {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(ncrs)
      .where(
        inArray(ncrs.status, [
          NcrStatus.OPEN,
          NcrStatus.REJECTED,
          NcrStatus.APPROVED,
        ]),
      );

    return count;
  }

  private async getOutsourcingOrdersPendingCount(): Promise<number> {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(outsourcingOrders)
      .where(
        eq(outsourcingOrders.status, OutsourcingOrderStatus.PENDING_APPROVAL),
      );

    return count;
  }

  private async getOutsourcingOrdersToProcessCount(): Promise<number> {
    const [{ count }] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(outsourcingOrders)
      .where(
        inArray(outsourcingOrders.status, [
          OutsourcingOrderStatus.DRAFT,
          OutsourcingOrderStatus.REJECTED,
          OutsourcingOrderStatus.APPROVED,
        ]),
      );

    return count;
  }

  private async getPurchaseRequestsPendingCount(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(purchaseRequests)
      .where(
        eq(purchaseRequests.status, PurchaseRequestStatus.PENDING_APPROVAL),
      );

    return row.count;
  }

  private async getPurchaseRequestsToSubmitCount(
    userId: string,
  ): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(purchaseRequests)
      .where(
        and(
          inArray(purchaseRequests.status, [
            PurchaseRequestStatus.DRAFT,
            PurchaseRequestStatus.REJECTED,
          ]),
          eq(purchaseRequests.createdBy, userId),
          isNull(purchaseRequests.archivedAt),
        ),
      );

    return row.count;
  }

  private async getPurchaseQuotationsPendingCount(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(purchaseQuotations)
      .where(
        eq(purchaseQuotations.status, PurchaseQuotationStatus.PENDING_APPROVAL),
      );

    return row.count;
  }

  private async getPurchaseQuotationsToQuoteCount(): Promise<number> {
    const quotedAgg = quotedQuantitySubquery(this.db);
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(purchaseRequestItems)
      .innerJoin(
        purchaseRequests,
        eq(purchaseRequests.id, purchaseRequestItems.purchaseRequestId),
      )
      .leftJoin(
        quotedAgg,
        eq(quotedAgg.purchaseRequestItemId, purchaseRequestItems.id),
      )
      .where(
        and(
          eq(purchaseRequests.status, PurchaseRequestStatus.APPROVED),
          isNull(purchaseRequestItems.cancelledAt),
          sql`coalesce(${quotedAgg.quotedQuantity}, 0) < ${purchaseRequestItems.quantity}`,
        ),
      );

    return row.count;
  }

  private async getPurchaseOrdersPendingCount(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(purchaseOrders)
      .where(
        eq(purchaseOrders.status, PurchaseOrderStatus.PENDING_CONFIRMATION),
      );

    return row.count;
  }

  private async getOrdersPendingCount(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(orders)
      .where(
        and(
          isNull(orders.deletedAt),
          eq(orders.status, OrderStatus.PENDING_CONFIRMATION),
        ),
      );

    return row.count;
  }

  private async getProductionOrdersPendingCount(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(productionOrders)
      .where(eq(productionOrders.status, ProductionOrderStatus.PENDING));

    return row.count;
  }

  private async getInventoryRequisitionsPendingCount(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(inventoryRequisitions)
      .where(
        eq(
          inventoryRequisitions.status,
          InventoryRequisitionStatus.PENDING_APPROVAL,
        ),
      );

    return row.count;
  }

  private async getOutboundOrdersPendingCount(): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(outboundOrders)
      .where(eq(outboundOrders.status, OutboundOrderStatus.PENDING_APPROVAL));

    return row.count;
  }
}
