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
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';

import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import {
  buildXlsxBuffer,
  XLSX_MIME,
  ensureExportWithinLimit,
  EXPORT_ROW_LIMIT,
} from '../../common/utils/excel.js';
import { hasFields } from '../../common/utils/object.js';
import {
  qualityQuantitiesToLines,
  type QualityQuantities,
} from '../../common/utils/quality-quantities.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { getFileTimestamp, vnToday, vnZone } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  businessPartners,
  files,
  InventoryDocumentStatus,
  InventoryIssueType,
  inventoryIssueItems,
  inventoryIssues,
  items,
  OrderItemStatus,
  orderItems,
  orders,
  OrderStatus,
  outboundOrderItems,
  outboundOrders,
  OutboundOrderInvoiceStatus,
  OutboundOrderStatus,
  productionJobs,
  productionOrders,
  ProductionOrderSourceType,
  StockQualityStatus,
  units,
  users,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  getInventoryBalancesForUpdate,
  onHandQuantityByItemSubquery,
} from '../inventory/item-stock.query.js';
import { getJobLastStep, getJobQcCoverage } from '../oqc/oqc.query.js';
import { issuedQuantityByOrderItemIdSubquery } from '../orders/orders.query.js';
import type { CreateOutboundOrderReq } from './schemas/create-outbound-order.req.schema.js';
import type { ExportOutboundOrdersReq } from './schemas/export-outbound-orders.req.schema.js';
import type { GetOutboundOrderStatsReq } from './schemas/get-outbound-order-stats.req.schema.js';
import type { GetOutboundOrdersReq } from './schemas/get-outbound-orders.req.schema.js';
import type { GetUnfulfilledOrderItemsReq } from './schemas/get-unfulfilled-order-items.req.schema.js';
import type { OutboundOrderItemReq } from './schemas/outbound-order-item.req.schema.js';
import type { RejectOutboundOrderReq } from './schemas/reject-outbound-order.req.schema.js';
import type { UpdateOutboundOrderInvoiceReq } from './schemas/update-outbound-order-invoice.req.schema.js';
import type { UpdateOutboundOrderReq } from './schemas/update-outbound-order.req.schema.js';
import { OUTBOUND_ORDER_EXPORT_COLUMNS } from './outbound-orders.export.js';
import {
  getOutboundHeldQuantities,
  HOLDING_STATUSES,
  outboundHeldQuantityByItemSubquery,
  orderPoNoMatch,
  outboundOrderLineMatchExists,
  outboundOrderSummarySubquery,
} from './outbound-orders.query.js';
import { z } from 'zod';
import {
  outboundOrderItemResSchema,
  type OutboundOrderItemRes,
} from './schemas/outbound-order-item.res.schema.js';
import {
  outboundOrderStatsResSchema,
  type OutboundOrderStatsRes,
} from './schemas/outbound-order-stats.res.schema.js';
import {
  outboundOrderResSchema,
  type OutboundOrderRes,
} from './schemas/outbound-order.res.schema.js';
import {
  pageOutboundOrderResSchema,
  type PageOutboundOrderRes,
} from './schemas/page-outbound-order.res.schema.js';
import {
  type UnfulfilledOrderItemRes,
  unfulfilledOrderItemResSchema,
} from './schemas/unfulfilled-order-item.res.schema.js';

const SENDABLE_STATUSES: OutboundOrderStatus[] = [
  OutboundOrderStatus.DRAFT,
  OutboundOrderStatus.REJECTED,
];

@Injectable()
export class OutboundOrdersService {
  private static readonly UNFULFILLED_ORDER_STATUSES = [
    OrderStatus.AWAITING_PRODUCTION,
    OrderStatus.IN_PROGRESS,
  ];

  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getOutboundOrders(
    query: GetOutboundOrdersReq,
  ): Promise<OffsetPaginatedDto<PageOutboundOrderRes>> {
    const where = this.buildOutboundOrderFilter(query);

    const summary = outboundOrderSummarySubquery(this.db);

    const [entities, [{ total }]] = await Promise.all([
      this.db
        .select({
          ...getTableColumns(outboundOrders),
          partner: getTableColumns(businessPartners),
          creatorBy: getTableColumns(users),
          orderCodes: sql<string[]>`coalesce(${summary.orderCodes}, '{}')`,
          buyerPoNos: sql<string[]>`coalesce(${summary.buyerPoNos}, '{}')`,
          totalQuantity:
            sql<number>`coalesce(${summary.totalQuantity}, 0)`.mapWith(Number),
        })
        .from(outboundOrders)
        .innerJoin(
          businessPartners,
          eq(businessPartners.id, outboundOrders.partnerId),
        )
        .leftJoin(users, eq(users.id, outboundOrders.createdBy))
        .leftJoin(summary, eq(summary.outboundOrderId, outboundOrders.id))
        .where(where)
        .orderBy(desc(outboundOrders.createdAt))
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db.select({ total: count() }).from(outboundOrders).where(where),
    ]);

    return new OffsetPaginatedDto(
      z.array(pageOutboundOrderResSchema).parse(entities),
      new OffsetPaginationDto(total, query),
    );
  }

  async getOutboundOrderStats(
    query: GetOutboundOrderStatsReq,
  ): Promise<OutboundOrderStatsRes> {
    const where = this.buildOutboundOrderFilter(query);

    const [stats] = await this.db
      .select({
        total: count(),
        pendingApproval:
          sql<number>`count(*) filter (where ${outboundOrders.status} = ${OutboundOrderStatus.PENDING_APPROVAL})`.mapWith(
            Number,
          ),
        pendingDelivery:
          sql<number>`count(*) filter (where ${outboundOrders.status} = ${OutboundOrderStatus.PENDING_DELIVERY})`.mapWith(
            Number,
          ),
        notInvoiced:
          sql<number>`count(*) filter (where ${outboundOrders.status} = ${OutboundOrderStatus.DELIVERED} and ${outboundOrders.invoiceStatus} = ${OutboundOrderInvoiceStatus.NOT_ISSUED})`.mapWith(
            Number,
          ),
      })
      .from(outboundOrders)
      .where(where);

    return outboundOrderStatsResSchema.parse(stats);
  }

  async exportOutboundOrders(
    query: ExportOutboundOrdersReq,
  ): Promise<StreamableFile> {
    const where = this.buildOutboundOrderFilter(query);

    const summary = outboundOrderSummarySubquery(this.db);

    const outboundOrdersForExport = await this.db
      .select({
        code: outboundOrders.code,
        partnerName: businessPartners.name,
        partnerCode: businessPartners.code,
        fulfillmentDate: outboundOrders.fulfillmentDate,
        fulfillmentType: outboundOrders.fulfillmentType,
        status: outboundOrders.status,
        invoiceStatus: outboundOrders.invoiceStatus,
        invoiceNo: outboundOrders.invoiceNo,
        invoiceDate: outboundOrders.invoiceDate,
        orderCodes: sql<string[]>`coalesce(${summary.orderCodes}, '{}')`,
        buyerPoNos: sql<string[]>`coalesce(${summary.buyerPoNos}, '{}')`,
        totalQuantity:
          sql<number>`coalesce(${summary.totalQuantity}, 0)`.mapWith(Number),
        note: outboundOrders.note,
        creatorName: users.fullName,
        createdAt: outboundOrders.createdAt,
      })
      .from(outboundOrders)
      .innerJoin(
        businessPartners,
        eq(businessPartners.id, outboundOrders.partnerId),
      )
      .leftJoin(users, eq(users.id, outboundOrders.createdBy))
      .leftJoin(summary, eq(summary.outboundOrderId, outboundOrders.id))
      .where(where)
      .orderBy(desc(outboundOrders.createdAt))
      .limit(EXPORT_ROW_LIMIT + 1);
    ensureExportWithinLimit(outboundOrdersForExport.length);

    const buffer = await buildXlsxBuffer(
      'Đơn giao hàng',
      OUTBOUND_ORDER_EXPORT_COLUMNS,
      outboundOrdersForExport,
    );
    const fileName = `don-giao-hang-${getFileTimestamp()}.xlsx`;

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  async getOutboundOrder(outboundOrderId: string): Promise<OutboundOrderRes> {
    const outboundOrder = await this.db.query.outboundOrders.findFirst({
      where: { id: outboundOrderId },
      with: {
        partner: true,
        creatorBy: true,
        senderBy: true,
        approverBy: true,
        rejecterBy: true,
        invoicerBy: true,
      },
    });

    if (!outboundOrder) {
      throw new AppException(ErrorCode.E195, HttpStatus.NOT_FOUND);
    }

    const [inventoryIssue] = await this.db
      .select({
        id: inventoryIssues.id,
        code: inventoryIssues.code,
        status: inventoryIssues.status,
      })
      .from(inventoryIssues)
      .where(eq(inventoryIssues.outboundOrderId, outboundOrderId))
      .limit(1);

    const blockedReason = await this.findBlockedReason(
      outboundOrderId,
      outboundOrder.status,
    );

    return outboundOrderResSchema.parse({
      ...outboundOrder,
      inventoryIssue: inventoryIssue ?? null,
      blockedReason,
    });
  }

  private async findBlockedReason(
    outboundOrderId: string,
    status: OutboundOrderStatus,
  ): Promise<ErrorCode | null> {
    const isSendable = SENDABLE_STATUSES.includes(status);
    if (!isSendable && status !== OutboundOrderStatus.PENDING_APPROVAL) {
      return null;
    }

    try {
      await this.db.transaction(async (tx) => {
        if (isSendable) {
          await this.ensureAllJobsQcCompleted(tx, outboundOrderId);
        }
        await this.ensureOutboundLinesFulfillable(tx, outboundOrderId);
        await this.ensureOutboundLinesIssuable(tx, outboundOrderId);
      });
    } catch (error) {
      if (error instanceof AppException) {
        return (error.getResponse() as { errorCode: ErrorCode }).errorCode;
      }
      throw error;
    }

    return null;
  }

  async getOutboundOrderItems(
    outboundOrderId: string,
  ): Promise<OutboundOrderItemRes[]> {
    await this.ensureOutboundOrderExists(outboundOrderId);

    const issuedQty = issuedQuantityByOrderItemIdSubquery(this.db);
    const onHand = onHandQuantityByItemSubquery(this.db);
    const held = outboundHeldQuantityByItemSubquery(this.db, outboundOrderId);

    const lineItems = await this.db
      .select({
        ...getTableColumns(outboundOrderItems),
        item: getTableColumns(items),
        imageFile: getTableColumns(files),
        revision: items.revision,
        unit: getTableColumns(units),
        productionJob: getTableColumns(productionJobs),
        order: getTableColumns(orders),
        orderedQuantity: orderItems.quantity,
        issuedQuantity:
          sql<number>`coalesce(${issuedQty.issuedQty}, 0)`.mapWith(Number),
        onHandQuantity: sql<number>`coalesce(${onHand.onHand}, 0)`.mapWith(
          Number,
        ),
        heldQuantity: sql<number>`coalesce(${held.heldQuantity}, 0)`.mapWith(
          Number,
        ),
        availableQuantity:
          sql<number>`coalesce(${onHand.onHand}, 0) - coalesce(${held.heldQuantity}, 0)`.mapWith(
            Number,
          ),
      })
      .from(outboundOrderItems)
      .innerJoin(items, eq(items.id, outboundOrderItems.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .leftJoin(files, eq(files.id, items.imageFileId))
      .leftJoin(
        productionJobs,
        eq(productionJobs.id, outboundOrderItems.productionJobId),
      )
      .innerJoin(orderItems, eq(orderItems.id, outboundOrderItems.orderItemId))
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .leftJoin(
        issuedQty,
        eq(issuedQty.orderItemId, outboundOrderItems.orderItemId),
      )
      .leftJoin(onHand, eq(onHand.itemId, outboundOrderItems.itemId))
      .leftJoin(held, eq(held.itemId, outboundOrderItems.itemId))
      .where(eq(outboundOrderItems.outboundOrderId, outboundOrderId))
      .orderBy(asc(outboundOrderItems.sortOrder));

    return z.array(outboundOrderItemResSchema).parse(lineItems);
  }

  async getUnfulfilledOrderItems(
    query: GetUnfulfilledOrderItemsReq,
  ): Promise<OffsetPaginatedDto<UnfulfilledOrderItemRes>> {
    const issuedQty = issuedQuantityByOrderItemIdSubquery(this.db);
    const onHand = onHandQuantityByItemSubquery(this.db);
    const held = outboundHeldQuantityByItemSubquery(
      this.db,
      query.excludeOutboundOrderId,
    );

    const issuedQtySql = () =>
      sql<number>`coalesce(${issuedQty.issuedQty}, 0)`.mapWith(Number);

    const availableQtySql = sql<number>`coalesce(${onHand.onHand}, 0) - coalesce(${held.heldQuantity}, 0)`;
    const itemKeyword = query.itemKeyword
      ? containsPattern(query.itemKeyword)
      : undefined;

    const where = and(
      isNull(orders.deletedAt),
      inArray(orders.status, OutboundOrdersService.UNFULFILLED_ORDER_STATUSES),
      eq(orderItems.status, OrderItemStatus.NORMAL),
      query.partnerId ? eq(orders.partnerId, query.partnerId) : undefined,
      query.poNo ? orderPoNoMatch(query.poNo) : undefined,
      query.jobCode
        ? unaccentILike(productionJobs.code, containsPattern(query.jobCode))
        : undefined,
      itemKeyword
        ? or(
            unaccentILike(items.code, itemKeyword),
            unaccentILike(items.name, itemKeyword),
            unaccentILike(items.revision, itemKeyword),
          )
        : undefined,
      query.deliverableOnly ? sql`${availableQtySql} > 0` : undefined,
      sql`${issuedQtySql()} < ${orderItems.quantity}`,
    );

    const [unfulfilledItems, [{ total }]] = await Promise.all([
      this.db
        .select({
          orderItemId: orderItems.id,
          partner: getTableColumns(businessPartners),
          order: getTableColumns(orders),
          job: getTableColumns(productionJobs),
          item: getTableColumns(items),
          imageFile: getTableColumns(files),
          revision: items.revision,
          unit: getTableColumns(units),
          orderedQuantity: orderItems.quantity,
          issuedQuantity: issuedQtySql(),
          onHandQuantity: sql<number>`coalesce(${onHand.onHand}, 0)`.mapWith(
            Number,
          ),
          heldQuantity: sql<number>`coalesce(${held.heldQuantity}, 0)`.mapWith(
            Number,
          ),
          availableQuantity: availableQtySql.mapWith(Number),
        })
        .from(orderItems)
        .innerJoin(orders, eq(orders.id, orderItems.orderId))
        .innerJoin(businessPartners, eq(businessPartners.id, orders.partnerId))
        .innerJoin(items, eq(items.id, orderItems.itemId))
        .innerJoin(units, eq(units.id, items.unitId))
        .leftJoin(files, eq(files.id, items.imageFileId))
        .leftJoin(
          productionOrders,
          and(
            eq(productionOrders.orderId, orders.id),
            eq(productionOrders.sourceType, ProductionOrderSourceType.ORDER),
          ),
        )
        .leftJoin(
          productionJobs,
          and(
            eq(productionJobs.productionOrderId, productionOrders.id),
            eq(productionJobs.itemId, orderItems.itemId),
          ),
        )
        .leftJoin(issuedQty, eq(issuedQty.orderItemId, orderItems.id))
        .leftJoin(onHand, eq(onHand.itemId, orderItems.itemId))
        .leftJoin(held, eq(held.itemId, orderItems.itemId))
        .where(where)
        .orderBy(desc(orders.createdAt))
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db
        .select({ total: count() })
        .from(orderItems)
        .innerJoin(orders, eq(orders.id, orderItems.orderId))
        .innerJoin(items, eq(items.id, orderItems.itemId))
        .leftJoin(
          productionOrders,
          and(
            eq(productionOrders.orderId, orders.id),
            eq(productionOrders.sourceType, ProductionOrderSourceType.ORDER),
          ),
        )
        .leftJoin(
          productionJobs,
          and(
            eq(productionJobs.productionOrderId, productionOrders.id),
            eq(productionJobs.itemId, orderItems.itemId),
          ),
        )
        .leftJoin(issuedQty, eq(issuedQty.orderItemId, orderItems.id))
        .leftJoin(onHand, eq(onHand.itemId, orderItems.itemId))
        .leftJoin(held, eq(held.itemId, orderItems.itemId))
        .where(where),
    ]);

    return new OffsetPaginatedDto(
      z.array(unfulfilledOrderItemResSchema).parse(unfulfilledItems),
      new OffsetPaginationDto(total, query),
    );
  }

  async createOutboundOrder(
    body: CreateOutboundOrderReq,
    userId: string,
  ): Promise<void> {
    await this.ensureBusinessPartnerExists(body.partnerId);
    this.ensureFulfillmentDateNotPast(body.fulfillmentDate);

    const { items: reqItems, ...outboundOrderFields } = body;

    await this.db.transaction(async (tx) => {
      const dayKey = Number(format(new Date(), 'yyMMdd', { in: vnZone }));
      const code = await generateDocumentCode(
        tx,
        DocumentType.OUTBOUND_ORDER,
        dayKey,
      );

      const [outboundOrder] = await tx
        .insert(outboundOrders)
        .values({ ...outboundOrderFields, code, createdBy: userId })
        .returning({ id: outboundOrders.id });

      await this.createOutboundOrderItems(
        tx,
        outboundOrder.id,
        body.partnerId,
        reqItems,
      );

      await this.ensureOutboundLinesFulfillable(tx, outboundOrder.id);
      await this.ensureOutboundLinesIssuable(tx, outboundOrder.id);
    });
  }

  async updateOutboundOrder(
    outboundOrderId: string,
    body: UpdateOutboundOrderReq,
  ): Promise<void> {
    const { items: itemsToReplace, ...outboundOrderFields } = body;

    await this.db.transaction(async (tx) => {
      const outboundOrder = await this.getOutboundOrderForUpdate(
        tx,
        outboundOrderId,
      );

      if (outboundOrder.status !== OutboundOrderStatus.DRAFT) {
        throw new AppException(ErrorCode.E259, HttpStatus.CONFLICT);
      }

      const { fulfillmentDate } = body;
      if (
        fulfillmentDate &&
        fulfillmentDate.getTime() !== outboundOrder.fulfillmentDate.getTime()
      ) {
        this.ensureFulfillmentDateNotPast(fulfillmentDate);
      }

      if (hasFields(outboundOrderFields)) {
        await tx
          .update(outboundOrders)
          .set(outboundOrderFields)
          .where(eq(outboundOrders.id, outboundOrderId));
      }

      await this.replaceOutboundOrderItems(
        tx,
        outboundOrderId,
        outboundOrder.partnerId,
        itemsToReplace,
      );

      await this.ensureOutboundLinesFulfillable(tx, outboundOrderId);
      await this.ensureOutboundLinesIssuable(tx, outboundOrderId);
    });
  }

  async cancelOutboundOrder(outboundOrderId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const outboundOrder = await this.getOutboundOrderForUpdate(
        tx,
        outboundOrderId,
      );

      const cancellableStatuses: OutboundOrderStatus[] = [
        OutboundOrderStatus.DRAFT,
        OutboundOrderStatus.PENDING_APPROVAL,
        OutboundOrderStatus.PENDING_DELIVERY,
      ];
      if (!cancellableStatuses.includes(outboundOrder.status)) {
        throw new AppException(ErrorCode.E257, HttpStatus.CONFLICT);
      }

      await tx
        .update(outboundOrders)
        .set({ status: OutboundOrderStatus.CANCELLED })
        .where(eq(outboundOrders.id, outboundOrderId));

      await tx
        .update(inventoryIssues)
        .set({ status: InventoryDocumentStatus.CANCELLED })
        .where(
          and(
            eq(inventoryIssues.outboundOrderId, outboundOrderId),
            eq(inventoryIssues.status, InventoryDocumentStatus.DRAFT),
          ),
        );
    });
  }

  async deleteOutboundOrder(outboundOrderId: string): Promise<void> {
    await this.ensureOutboundOrderDraft(outboundOrderId);

    const deletedOutboundOrders = await this.db
      .delete(outboundOrders)
      .where(
        and(
          eq(outboundOrders.id, outboundOrderId),
          eq(outboundOrders.status, OutboundOrderStatus.DRAFT),
        ),
      )
      .returning({ id: outboundOrders.id });
    if (!deletedOutboundOrders.length) {
      throw new AppException(ErrorCode.E258, HttpStatus.CONFLICT);
    }
  }

  private buildOutboundOrderFilter(
    filters: ExportOutboundOrdersReq,
  ): SQL | undefined {
    return and(
      filters.q
        ? unaccentILike(outboundOrders.code, containsPattern(filters.q))
        : undefined,
      filters.partnerId
        ? eq(outboundOrders.partnerId, filters.partnerId)
        : undefined,
      filters.status ? eq(outboundOrders.status, filters.status) : undefined,
      filters.fulfillmentType
        ? eq(outboundOrders.fulfillmentType, filters.fulfillmentType)
        : undefined,
      filters.startDate
        ? gte(outboundOrders.fulfillmentDate, filters.startDate)
        : undefined,
      filters.endDate
        ? lte(outboundOrders.fulfillmentDate, filters.endDate)
        : undefined,
      filters.invoiceStatus
        ? eq(outboundOrders.invoiceStatus, filters.invoiceStatus)
        : undefined,
      outboundOrderLineMatchExists(this.db, filters),
    );
  }

  private ensureFulfillmentDateNotPast(fulfillmentDate: Date): void {
    if (fulfillmentDate < vnToday()) {
      throw new AppException(ErrorCode.E338, HttpStatus.UNPROCESSABLE_ENTITY);
    }
  }

  private async ensureOutboundOrderDraft(
    outboundOrderId: string,
  ): Promise<void> {
    const outboundOrder = await this.db.query.outboundOrders.findFirst({
      columns: { status: true },
      where: { id: outboundOrderId },
    });

    if (!outboundOrder) {
      throw new AppException(ErrorCode.E195, HttpStatus.NOT_FOUND);
    }

    if (outboundOrder.status !== OutboundOrderStatus.DRAFT) {
      throw new AppException(ErrorCode.E258, HttpStatus.CONFLICT);
    }
  }

  private async createOutboundOrderItems(
    tx: DbTransaction,
    outboundOrderId: string,
    partnerId: string,
    items: OutboundOrderItemReq[],
  ): Promise<void> {
    const orderLines = await tx.query.orderItems.findMany({
      columns: { id: true, itemId: true },
      with: { order: { columns: { partnerId: true } } },
      where: { id: { in: items.map((item) => item.orderItemId) } },
    });

    const lines = items.map((item, index) => {
      const orderLine = orderLines.find((line) => line.id === item.orderItemId);

      if (!orderLine) {
        throw new AppException(ErrorCode.E190, HttpStatus.NOT_FOUND);
      }

      if (orderLine.order.partnerId !== partnerId) {
        throw new AppException(ErrorCode.E192, HttpStatus.CONFLICT);
      }

      return {
        ...item,
        itemId: orderLine.itemId,
        outboundOrderId,
        sortOrder: index,
      };
    });

    await tx.insert(outboundOrderItems).values(lines);
  }

  private async replaceOutboundOrderItems(
    tx: DbTransaction,
    outboundOrderId: string,
    partnerId: string,
    items: OutboundOrderItemReq[],
  ): Promise<void> {
    await tx
      .delete(outboundOrderItems)
      .where(eq(outboundOrderItems.outboundOrderId, outboundOrderId));

    await this.createOutboundOrderItems(tx, outboundOrderId, partnerId, items);
  }

  async sendOutboundOrder(
    outboundOrderId: string,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const outboundOrder = await this.getOutboundOrderForUpdate(
        tx,
        outboundOrderId,
      );

      if (!SENDABLE_STATUSES.includes(outboundOrder.status)) {
        throw new AppException(ErrorCode.E239, HttpStatus.CONFLICT);
      }

      await this.ensureAllJobsQcCompleted(tx, outboundOrderId);
      await this.ensureOutboundLinesFulfillable(tx, outboundOrderId);
      await this.ensureOutboundLinesIssuable(tx, outboundOrderId);

      await tx
        .update(outboundOrders)
        .set({
          status: OutboundOrderStatus.PENDING_APPROVAL,
          sentBy: userId,
          sentAt: new Date(),
          rejectionReason: null,
        })
        .where(eq(outboundOrders.id, outboundOrderId));
    });
  }

  async approveOutboundOrder(
    outboundOrderId: string,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const outboundOrder = await this.getOutboundOrderForUpdate(
        tx,
        outboundOrderId,
      );

      if (outboundOrder.status !== OutboundOrderStatus.PENDING_APPROVAL) {
        throw new AppException(ErrorCode.E240, HttpStatus.CONFLICT);
      }

      await this.ensureOutboundLinesFulfillable(tx, outboundOrderId);
      await this.ensureOutboundLinesIssuable(tx, outboundOrderId);

      await tx
        .update(outboundOrders)
        .set({
          status: OutboundOrderStatus.PENDING_DELIVERY,
          approvedBy: userId,
          approvedAt: new Date(),
        })
        .where(eq(outboundOrders.id, outboundOrderId));

      await this.createSalesIssueDraft(tx, outboundOrderId, userId);
    });
  }

  private async ensureOutboundLinesFulfillable(
    tx: DbTransaction,
    outboundOrderId: string,
  ): Promise<void> {
    const orderItemIds = tx
      .select({ orderItemId: outboundOrderItems.orderItemId })
      .from(outboundOrderItems)
      .where(eq(outboundOrderItems.outboundOrderId, outboundOrderId));

    const lockedLines = await tx
      .select({
        lineStatus: orderItems.status,
        orderStatus: orders.status,
        orderDeletedAt: orders.deletedAt,
      })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .where(inArray(orderItems.id, orderItemIds))
      .orderBy(orderItems.id)
      .for('no key update', { of: orderItems });

    const hasUndeliverableLine = lockedLines.some(
      (line) =>
        line.lineStatus !== OrderItemStatus.NORMAL ||
        line.orderDeletedAt ||
        !OutboundOrdersService.UNFULFILLED_ORDER_STATUSES.includes(
          line.orderStatus,
        ),
    );
    if (hasUndeliverableLine) {
      throw new AppException(ErrorCode.E191, HttpStatus.CONFLICT);
    }

    const issuedQty = issuedQuantityByOrderItemIdSubquery(tx, orderItemIds);
    const [exceededLine] = await tx
      .select({ orderItemId: orderItems.id })
      .from(orderItems)
      .innerJoin(
        outboundOrderItems,
        eq(outboundOrderItems.orderItemId, orderItems.id),
      )
      .innerJoin(
        outboundOrders,
        eq(outboundOrders.id, outboundOrderItems.outboundOrderId),
      )
      .leftJoin(issuedQty, eq(issuedQty.orderItemId, orderItems.id))
      .where(
        and(
          inArray(orderItems.id, orderItemIds),
          or(
            inArray(outboundOrders.status, HOLDING_STATUSES),
            eq(outboundOrders.id, outboundOrderId),
          ),
        ),
      )
      .groupBy(orderItems.id, issuedQty.issuedQty)
      .having(
        sql`sum(${outboundOrderItems.quantity} + ${outboundOrderItems.ngQuantity}) > ${orderItems.quantity} - coalesce(${issuedQty.issuedQty}, 0)`,
      )
      .limit(1);

    if (exceededLine) {
      throw new AppException(ErrorCode.E193, HttpStatus.CONFLICT);
    }
  }

  private async ensureOutboundLinesIssuable(
    tx: DbTransaction,
    outboundOrderId: string,
  ): Promise<void> {
    const lines = await tx
      .select({
        itemId: outboundOrderItems.itemId,
        quantity: outboundOrderItems.quantity,
        ngQuantity: outboundOrderItems.ngQuantity,
      })
      .from(outboundOrderItems)
      .where(eq(outboundOrderItems.outboundOrderId, outboundOrderId));

    const requestedByItemId = new Map<string, QualityQuantities>();
    for (const line of lines) {
      const requested = requestedByItemId.get(line.itemId) ?? {
        okQty: 0,
        ngQty: 0,
      };
      requestedByItemId.set(line.itemId, {
        okQty: requested.okQty + line.quantity,
        ngQty: requested.ngQty + line.ngQuantity,
      });
    }
    const itemIds = [...requestedByItemId.keys()];

    const [balances, heldByItemId] = await Promise.all([
      getInventoryBalancesForUpdate(tx, itemIds),
      getOutboundHeldQuantities(tx, {
        itemIds,
        excludeOutboundOrderId: outboundOrderId,
      }),
    ]);
    const onHandByItemId = new Map<string, QualityQuantities>();
    for (const balance of balances) {
      const onHand = onHandByItemId.get(balance.itemId) ?? {
        okQty: 0,
        ngQty: 0,
      };
      if (balance.qualityStatus === StockQualityStatus.OK) {
        onHand.okQty = balance.quantity;
      } else {
        onHand.ngQty = balance.quantity;
      }
      onHandByItemId.set(balance.itemId, onHand);
    }

    for (const [itemId, requested] of requestedByItemId) {
      const held = heldByItemId.get(itemId) ?? { okQty: 0, ngQty: 0 };
      const onHand = onHandByItemId.get(itemId) ?? {
        okQty: 0,
        ngQty: 0,
      };
      const isShort =
        requested.okQty > onHand.okQty - held.okQty ||
        requested.ngQty > onHand.ngQty - held.ngQty;

      if (isShort) {
        throw new AppException(ErrorCode.E194, HttpStatus.CONFLICT);
      }
    }
  }

  async rejectOutboundOrder(
    outboundOrderId: string,
    body: RejectOutboundOrderReq,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const outboundOrder = await this.getOutboundOrderForUpdate(
        tx,
        outboundOrderId,
      );

      if (outboundOrder.status !== OutboundOrderStatus.PENDING_APPROVAL) {
        throw new AppException(ErrorCode.E240, HttpStatus.CONFLICT);
      }

      await tx
        .update(outboundOrders)
        .set({
          status: OutboundOrderStatus.REJECTED,
          rejectedBy: userId,
          rejectedAt: new Date(),
          rejectionReason: body.reason,
        })
        .where(eq(outboundOrders.id, outboundOrderId));
    });
  }

  private async ensureAllJobsQcCompleted(
    tx: DbTransaction,
    outboundOrderId: string,
  ): Promise<void> {
    const jobRows = await tx
      .selectDistinct({ productionJobId: outboundOrderItems.productionJobId })
      .from(outboundOrderItems)
      .where(eq(outboundOrderItems.outboundOrderId, outboundOrderId));

    const jobIds = jobRows
      .map((line) => line.productionJobId)
      .filter((jobId): jobId is string => jobId !== null);

    for (const jobId of jobIds) {
      const [coverage, lastStep] = await Promise.all([
        getJobQcCoverage(tx, jobId),
        getJobLastStep(tx, jobId),
      ]);
      const hasPassedLot = lastStep?.operationId
        ? coverage.lastStepInspectedCount > 0
        : coverage.open === 0;
      if (coverage.total === 0 || coverage.openIqc > 0 || !hasPassedLot) {
        throw new AppException(ErrorCode.E205, HttpStatus.CONFLICT);
      }
    }
  }

  async updateOutboundOrderInvoice(
    outboundOrderId: string,
    body: UpdateOutboundOrderInvoiceReq,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const lockedOutboundOrder = await this.getOutboundOrderForUpdate(
        tx,
        outboundOrderId,
      );

      if (lockedOutboundOrder.status !== OutboundOrderStatus.DELIVERED) {
        throw new AppException(ErrorCode.E320, HttpStatus.CONFLICT);
      }

      await tx
        .update(outboundOrders)
        .set({
          invoiceStatus: OutboundOrderInvoiceStatus.ISSUED,
          invoiceNo: body.invoiceNo,
          invoiceDate: body.invoiceDate,
          invoicedBy: userId,
          invoicedAt: new Date(),
        })
        .where(eq(outboundOrders.id, outboundOrderId));
    });
  }

  private async createSalesIssueDraft(
    tx: DbTransaction,
    outboundOrderId: string,
    userId: string,
  ): Promise<void> {
    const itemsToIssue = await tx
      .select({
        itemId: outboundOrderItems.itemId,
        quantity: outboundOrderItems.quantity,
        ngQuantity: outboundOrderItems.ngQuantity,
        orderItemId: outboundOrderItems.orderItemId,
        unitId: items.unitId,
      })
      .from(outboundOrderItems)
      .innerJoin(items, eq(items.id, outboundOrderItems.itemId))
      .where(eq(outboundOrderItems.outboundOrderId, outboundOrderId));

    const issueDate = vnToday();
    const year = vnZone(issueDate).getFullYear();
    const issueCode = await generateDocumentCode(
      tx,
      DocumentType.INVENTORY_ISSUE,
      year,
    );

    const [salesIssue] = await tx
      .insert(inventoryIssues)
      .values({
        code: issueCode,
        issueType: InventoryIssueType.SALES,
        issueDate,
        outboundOrderId,
        createdBy: userId,
      })
      .returning({ id: inventoryIssues.id });

    await tx.insert(inventoryIssueItems).values(
      itemsToIssue.flatMap((item) =>
        qualityQuantitiesToLines({
          okQty: item.quantity,
          ngQty: item.ngQuantity,
        }).map((line) => ({
          ...line,
          issueId: salesIssue.id,
          itemId: item.itemId,
          unitId: item.unitId,
          orderItemId: item.orderItemId,
        })),
      ),
    );
  }

  private async getOutboundOrderForUpdate(
    tx: DbTransaction,
    outboundOrderId: string,
  ) {
    const [outboundOrder] = await tx
      .select()
      .from(outboundOrders)
      .where(eq(outboundOrders.id, outboundOrderId))
      .for('update');

    if (!outboundOrder) {
      throw new AppException(ErrorCode.E195, HttpStatus.NOT_FOUND);
    }

    return outboundOrder;
  }

  private async ensureOutboundOrderExists(
    outboundOrderId: string,
  ): Promise<void> {
    const existing = await this.db.query.outboundOrders.findFirst({
      columns: { id: true },
      where: { id: outboundOrderId },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E195, HttpStatus.NOT_FOUND);
    }
  }

  private async ensureBusinessPartnerExists(partnerId: string): Promise<void> {
    const existing = await this.db.query.businessPartners.findFirst({
      columns: { id: true },
      where: { id: partnerId, deletedAt: { isNull: true } },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E009, HttpStatus.NOT_FOUND);
    }
  }
}
