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
} from 'drizzle-orm';

import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { buildXlsxBuffer, XLSX_MIME } from '../../common/utils/excel.js';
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
import { getJobFinalOperation, getJobQcCoverage } from '../oqc/oqc.query.js';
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

@Injectable()
export class OutboundOrdersService {
  // Order còn "chưa hoàn thành" theo nghĩa DO: đã qua cổng duyệt, chưa xong/chưa huỷ. Cùng tập
  // trạng thái `openOrderDemandByItemSubquery` (`inventory.query.ts`) dùng cho nhu cầu đơn đang mở.
  private static readonly UNFULFILLED_ORDER_STATUSES = [
    OrderStatus.AWAITING_PRODUCTION,
    OrderStatus.IN_PROGRESS,
  ];

  private static readonly MAX_EXPORT_ROWS = 10_000;

  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getOutboundOrders(
    query: GetOutboundOrdersReq,
  ): Promise<OffsetPaginatedDto<PageOutboundOrderRes>> {
    const where = and(
      query.q
        ? unaccentILike(outboundOrders.code, containsPattern(query.q))
        : undefined,
      query.partnerId
        ? eq(outboundOrders.partnerId, query.partnerId)
        : undefined,
      query.status ? eq(outboundOrders.status, query.status) : undefined,
      query.fulfillmentType
        ? eq(outboundOrders.fulfillmentType, query.fulfillmentType)
        : undefined,
      query.startDate
        ? gte(outboundOrders.fulfillmentDate, query.startDate)
        : undefined,
      query.endDate
        ? lte(outboundOrders.fulfillmentDate, query.endDate)
        : undefined,
      query.invoiceStatus
        ? eq(outboundOrders.invoiceStatus, query.invoiceStatus)
        : undefined,
      outboundOrderLineMatchExists(this.db, query),
    );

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

  /** Không lọc theo trạng thái: `total` đếm mọi DO, `notInvoiced` chỉ đếm DO đã giao chưa xuất hóa
   * đơn, để bấm vào một thẻ không làm con số đổi. Bộ lọc tách riêng khỏi `getOutboundOrders` như
   * `exportOutboundOrders`: route độc lập, sửa filter route nào chỉ route đó đổi. */
  async getOutboundOrderStats(
    query: GetOutboundOrderStatsReq,
  ): Promise<OutboundOrderStatsRes> {
    const where = and(
      query.q
        ? unaccentILike(outboundOrders.code, containsPattern(query.q))
        : undefined,
      query.partnerId
        ? eq(outboundOrders.partnerId, query.partnerId)
        : undefined,
      query.fulfillmentType
        ? eq(outboundOrders.fulfillmentType, query.fulfillmentType)
        : undefined,
      query.startDate
        ? gte(outboundOrders.fulfillmentDate, query.startDate)
        : undefined,
      query.endDate
        ? lte(outboundOrders.fulfillmentDate, query.endDate)
        : undefined,
      outboundOrderLineMatchExists(this.db, query),
    );

    const [stats] = await this.db
      .select({
        total: count(),
        notInvoiced:
          sql<number>`count(*) filter (where ${outboundOrders.status} = ${OutboundOrderStatus.DELIVERED} and ${outboundOrders.invoiceStatus} = ${OutboundOrderInvoiceStatus.NOT_ISSUED})`.mapWith(
            Number,
          ),
      })
      .from(outboundOrders)
      .where(where);

    return outboundOrderStatsResSchema.parse(stats);
  }

  /** Cắt im lặng ở `MAX_EXPORT_ROWS`, không báo lỗi khi vượt trần. Bộ lọc tách riêng khỏi
   * `getOutboundOrders` dù trông giống nhau: hai route độc lập, sửa filter route nào chỉ route đó
   * đổi. Riêng bộ lọc theo dòng (`outboundOrderLineMatchExists`) dùng chung có chủ đích. */
  async exportOutboundOrders(
    query: ExportOutboundOrdersReq,
  ): Promise<StreamableFile> {
    const where = and(
      query.q
        ? unaccentILike(outboundOrders.code, containsPattern(query.q))
        : undefined,
      query.partnerId
        ? eq(outboundOrders.partnerId, query.partnerId)
        : undefined,
      query.status ? eq(outboundOrders.status, query.status) : undefined,
      query.fulfillmentType
        ? eq(outboundOrders.fulfillmentType, query.fulfillmentType)
        : undefined,
      query.startDate
        ? gte(outboundOrders.fulfillmentDate, query.startDate)
        : undefined,
      query.endDate
        ? lte(outboundOrders.fulfillmentDate, query.endDate)
        : undefined,
      query.invoiceStatus
        ? eq(outboundOrders.invoiceStatus, query.invoiceStatus)
        : undefined,
      outboundOrderLineMatchExists(this.db, query),
    );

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
      .limit(OutboundOrdersService.MAX_EXPORT_ROWS);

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

    return outboundOrderResSchema.parse({
      ...outboundOrder,
      inventoryIssue: inventoryIssue ?? null,
    });
  }

  /** `.select()` + join tường minh thay vì `db.query` lồng 2 cấp: DTO nhận `item`/`unit` cùng
   * cấp (không lồng `item.unit`) nên khớp thẳng shape select. Các cột SL tồn kho `LEFT JOIN` 3
   * subquery; "Đã giữ" truyền `excludeOutboundOrderId = outboundOrderId` để phiếu đang xem không
   * tự trừ mình, cùng lý do `ensureOutboundLinesIssuable` khi kiểm `E194`. */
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

  /** Popup "Chọn PO/Job cần giao" — dòng `order_items` còn `NORMAL` và chưa xuất đủ của đơn
   * `AWAITING_PRODUCTION`/`IN_PROGRESS`; lọc thêm `partnerId` khi mở lại từ trang Sửa một DO đã có
   * khách hàng. Các cột tồn kho cùng khuôn `getOutboundOrderItems`; `excludeOutboundOrderId` loại
   * chính phiếu đang sửa khỏi "Đã giữ". */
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

    // Danh sách và đếm dùng chung `where` (tham chiếu `orders`/`items`/`productionJobs` và các
    // subquery đã xuất/tồn/giữ) — query đếm phải join đủ các bảng đó, thiếu thì `total` lệch hoặc
    // lỗi cột.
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

  /** Tạo phiếu DO — luôn `DRAFT`, chưa đụng tồn kho thật. Giữ chỗ thành phẩm bắt đầu ngay ở đây
   * (`docs/CODEMAPS/sales.md`): `ensureOutboundLinesFulfillable` chặn `E191`/`E193` (dòng đơn không
   * giao được, vượt SL còn phải giao), `ensureOutboundLinesIssuable` chặn `E194` nếu vượt tồn khả
   * dụng. `productionJobId` do client gửi (lấy từ popup `unfulfilled-order-items`), không resolve lại. */
  async createOutboundOrder(
    body: CreateOutboundOrderReq,
    userId: string,
  ): Promise<void> {
    await this.ensureBusinessPartnerExists(body.partnerId);
    this.ensureFulfillmentDateNotPast(body.fulfillmentDate);

    const { items: reqItems, ...outboundOrderFields } = body;

    await this.db.transaction(async (tx) => {
      // Ngày là lúc tạo phiếu, không phải `fulfillmentDate` (có thể ở tương lai). `yyMMdd` đi vào
      // tham số `year` để mỗi ngày có một dãy số riêng.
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

  /** Sửa — chỉ khi `DRAFT` (`E259`), replace-all dòng (delete + reinsert, cùng khuôn
   * `InventoryRequisitionsService.replaceRequisitionItems`), rồi kiểm lại `E191`/`E193`/`E194` vì
   * dòng và SL có thể đổi. `partnerId` bất biến nên không cần `ensureBusinessPartnerExists` lại. */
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

      // Form sửa gửi lại cả ngày giao cũ, nên chỉ chặn ngày quá khứ khi ngày thực sự đổi.
      const { fulfillmentDate } = body;
      if (
        fulfillmentDate &&
        fulfillmentDate.getTime() !== outboundOrder.fulfillmentDate.getTime()
      ) {
        this.ensureFulfillmentDateNotPast(fulfillmentDate);
      }

      // `items` là trường bắt buộc nên body chỉ có `items` là hợp lệ, khi đó không còn cột nào để set.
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

  /** `DRAFT`/`PENDING_APPROVAL`/`PENDING_DELIVERY` → `CANCELLED` (`E257` với trạng thái khác, kể cả
   * `REJECTED`/`DELIVERED`). Ba trạng thái trên chưa xuất kho nên chưa có `inventory_transactions`
   * nào để đảo; phiếu xuất nháp sinh lúc duyệt huỷ theo. Giữ chỗ FG tự hết vì `HOLDING_STATUSES`
   * (`outbound-orders.query.ts`) không còn khớp `CANCELLED`. */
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

  /** Xoá — chỉ khi `DRAFT` (`E258`), hard delete, cùng khuôn
   * `InventoryRequisitionsService.deleteInventoryRequisition`: một write nên không transaction,
   * không khoá `FOR UPDATE`. `outbound_order_items` xoá theo qua cascade. */
  async deleteOutboundOrder(outboundOrderId: string): Promise<void> {
    await this.ensureOutboundOrderDraft(outboundOrderId);

    await this.db
      .delete(outboundOrders)
      .where(eq(outboundOrders.id, outboundOrderId));
  }

  /** Ngày giao không ở quá khứ theo giờ VN (`E338`). */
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

  /** Dòng giao phải trỏ tới dòng đơn còn tồn tại (`E190`) của đúng khách trên phiếu (`E192`); mã
   * hàng lấy theo dòng đơn, không nhận từ client. */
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

  /** `DRAFT`/`REJECTED` → `PENDING_APPROVAL` — chạy gate QC, rồi kiểm lại `E194`
   * (`ensureOutboundLinesIssuable`) vì tồn có thể đổi từ lúc tạo; `approveOutboundOrder` kiểm lại
   * lần nữa cùng lý do. */
  async sendOutboundOrder(
    outboundOrderId: string,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const outboundOrder = await this.getOutboundOrderForUpdate(
        tx,
        outboundOrderId,
      );

      if (
        outboundOrder.status !== OutboundOrderStatus.DRAFT &&
        outboundOrder.status !== OutboundOrderStatus.REJECTED
      ) {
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

  /** `PENDING_APPROVAL → PENDING_DELIVERY` ("Chờ xuất kho") và sinh phiếu xuất `SALES` nháp — chưa
   * trừ tồn, thủ kho ghi sổ phiếu đó thì DO mới `DELIVERED`. Gate QC chỉ chạy 1 lần ở `send`.
   * Kiểm lại `E194` vì một `POST /inventory-issues` thủ công có thể rút tồn FG giữa hai bước mà
   * không đụng DO nào. */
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

  /** Σ SL giao của một dòng đơn (phiếu này và các phiếu khác đang giữ chỗ) không vượt SL đặt trừ SL
   * đã xuất (`E193`). Khoá dòng đơn trước khi đọc, không thì hai DO cùng một dòng đơn cùng lọt. */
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
      // Khoá theo thứ tự `id` để hai DO chung dòng đơn không khoá chéo nhau.
      .orderBy(orderItems.id)
      // `no key update`: không chặn khoá `KEY SHARE` mà FK lấy khi chèn dòng DO/bút toán (deadlock).
      .for('no key update', { of: orderItems });

    // Đơn có thể bị huỷ/xoá sau khi phiếu đã tạo: kiểm lại như lúc tạo.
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
          // Gửi lại phiếu `REJECTED`: phiếu này chưa giữ chỗ nhưng SL của nó vẫn phải tính.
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

  /** Chốt chặn "Σ SL cùng vật tư ≤ Có thể giao" (`E194`, Có thể giao = Tồn kho FG − Đã giữ của DO
   * khác đang giữ chỗ), kiểm riêng từng ngăn tồn: SL OK so tồn OK, SL NG so tồn NG — gọi từ cả
   * `send` (chốt thật) lẫn `approve` (kiểm lại), cùng khuôn
   * `InventoryRequisitionsService.validateRequisitionLines`. Khoá `inventory_balances` trước khi
   * đọc, không thì hai DO gửi duyệt đồng thời cùng đọc một số "Đã giữ" và cùng lọt. Cộng dồn theo
   * `itemId` trước khi so vì một DO được phép có nhiều dòng cùng vật tư. */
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

    // Một DO có nhiều dòng cùng mã: cộng lại trước khi so với tồn.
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

    // `getInventoryBalancesForUpdate` đã khoá VÀ trả về đúng các dòng cần, không đọc lại lần hai.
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

    // Mỗi ngăn tính riêng: SL OK so tồn OK, SL NG so tồn NG, mỗi bên trừ phần DO khác đang giữ.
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

  /** `PENDING_APPROVAL → REJECTED` — `send` lại được từ đây, nhưng không sửa dòng được
   * (`updateOutboundOrder` chỉ nhận `DRAFT`) và không huỷ được (`E257`). */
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

  /** Chặn (`E205`) nếu một Job trong các dòng (bỏ qua dòng `productionJobId = null`) chưa có lô QC
   * nào qua (`getJobQcCoverage`) hoặc còn IQC chưa `COMPLETED`. Chỉ gọi ở `sendOutboundOrder`.
   *
   * Rules:
   * - Job có OQC thành phẩm: chỉ cần >= 1 lô `COMPLETED`; lô khác đang dở không chặn giao phần đã
   *   đạt. SL giao vẫn bị chặn bởi tồn thực (`E194`) vì thành phẩm chỉ vào kho sau khi lô qua OQC
   *   và được nhập.
   * - Job không có OQC (node FG không khai routing): chặn khi còn bất kỳ dòng QC nào chưa
   *   `COMPLETED`. */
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
      const [coverage, finalOperation] = await Promise.all([
        getJobQcCoverage(tx, jobId),
        getJobFinalOperation(tx, jobId),
      ]);
      const hasPassedLot = finalOperation?.operationId
        ? coverage.finalCompleted > 0
        : coverage.open === 0;
      if (coverage.total === 0 || coverage.openIqc > 0 || !hasPassedLot) {
        throw new AppException(ErrorCode.E205, HttpStatus.CONFLICT);
      }
    }
  }

  /** Chỉ DO đã giao (`DELIVERED`, `E320`); nhập lại để sửa số hóa đơn được. Lưu là tự thành
   * `ISSUED`. Khoá dòng DO để hai lần lưu đồng thời không ghi chồng nhau. */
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

  /** Phiếu xuất `SALES` nháp của DO vừa duyệt: thủ kho vào đó xác nhận xuất, lúc ghi sổ DO mới
   * thành `DELIVERED` (`InventoryIssuesService.postInventoryIssue`). */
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

    // Mỗi dòng DO tách tối đa hai dòng phiếu xuất: một cho ngăn OK, một cho ngăn NG.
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

  /** Khoá dòng phiếu (`FOR UPDATE`) rồi trả về — chỉ gọi trong transaction, cùng khuôn
   * `InventoryIssuesService.getInventoryIssueForUpdate`. */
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
