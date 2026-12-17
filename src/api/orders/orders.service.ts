import { readFile } from 'node:fs/promises';

import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { format } from 'date-fns';
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  getTableColumns,
  gte,
  inArray,
  isNull,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { buildXlsxFromTemplate, XLSX_MIME } from '../../common/utils/excel.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import {
  VN_NOW,
  getFileTimestamp,
  vnTimestamp,
  vnZone,
} from '../../common/utils/time.js';
import { formatDecimal, moneyDecimals } from '../../common/utils/decimal.js';
import { amountToWords } from '../../common/utils/amount-to-words.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { ORDER_PAYMENT_TERM_LABELS } from '../../constants/payment-term.constant.js';
import {
  FormTemplateType,
  buildFormPdfFileName,
} from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  partnerPeople,
  businessPartners,
  Currency,
  files,
  orderFiles,
  orderItems,
  OrderItemStatus,
  orders,
  OrderStatus,
  productionOrderItems,
  productionOrders,
  ProductionOrderSourceType,
  ProductionOrderStatus,
  items,
  ItemType,
  units,
  users,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { FilesService } from '../files/files.service.js';
import { ProductionOrdersService } from '../production-orders/production-orders.service.js';
import { CreateOrderReqDto } from './dto/create-order.req.dto.js';
import { ExportOrdersSummaryPdfReqDto } from './dto/export-orders-summary-pdf.req.dto.js';
import { ExportOrdersReqDto } from './dto/export-orders.req.dto.js';
import { GetOrdersReqDto } from './dto/get-orders.req.dto.js';
import { OrderItemReqDto } from './dto/order-item.req.dto.js';
import { OrderItemResDto } from './dto/order-item.res.dto.js';
import { OrderResDto } from './dto/order.res.dto.js';
import { OrderStatsResDto } from './dto/order-stats.res.dto.js';
import { PageOrderResDto } from './dto/page-order.res.dto.js';
import { CompleteOrderReqDto } from './dto/complete-order.req.dto.js';
import { RejectOrderReqDto } from './dto/reject-order.req.dto.js';
import { UpdateOrderBuyerPoReqDto } from './dto/update-order-buyer-po.req.dto.js';
import { UpdateOrderReqDto } from './dto/update-order.req.dto.js';
import {
  ORDER_ITEM_TRACKING_COLUMNS,
  ORDER_TRACKING_FIRST_DATA_ROW,
  ORDER_TRACKING_TEMPLATE_PATH,
  OrderItemTracking,
} from './orders.export.js';
import {
  invoicesByOrderItemIdSubquery,
  issuedQuantityByOrderItemIdSubquery,
  toVndSql,
} from './orders.query.js';

/** Đơn hàng: `DRAFT` → ... → `AWAITING_PRODUCTION` (duyệt Giám đốc) → `IN_PROGRESS`. Vòng đời +
 * business rule đầy đủ: `docs/CODEMAPS/sales.md`. */
@Injectable()
export class OrdersService {
  private static readonly MAX_EXPORT_ROWS = 10_000;
  private static readonly MAX_SUMMARY_PDF_ORDERS = 1_000;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly filesService: FilesService,
    private readonly productionOrdersService: ProductionOrdersService,
    private readonly pdfRendererService: PdfRendererService,
  ) {}

  async getOrders(
    reqDto: GetOrdersReqDto,
  ): Promise<OffsetPaginatedDto<PageOrderResDto>> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
    const where = and(
      isNull(orders.deletedAt),
      // `q` khớp mã đơn, HOẶC tên/mã khách hàng, HOẶC tên/mã sản phẩm nằm trong dòng đơn — 1 ô
      // tìm kiếm duy nhất, không tách field riêng. `EXISTS` tự correlate qua `partnerId`/`orderId`
      // nên dùng chung được cho cả câu đếm total lẫn câu lấy trang, không cần join `businessPartners`.
      keyword
        ? or(
            unaccentILike(orders.code, keyword),
            unaccentILike(orders.buyerPoNo, keyword),
            exists(
              this.db
                .select({ one: sql`1` })
                .from(businessPartners)
                .where(
                  and(
                    eq(businessPartners.id, orders.partnerId),
                    or(
                      unaccentILike(businessPartners.name, keyword),
                      unaccentILike(businessPartners.code, keyword),
                    ),
                  ),
                ),
            ),
            exists(
              this.db
                .select({ one: sql`1` })
                .from(orderItems)
                .innerJoin(items, eq(items.id, orderItems.itemId))
                .where(
                  and(
                    eq(orderItems.orderId, orders.id),
                    or(
                      unaccentILike(items.name, keyword),
                      unaccentILike(items.code, keyword),
                    ),
                  ),
                ),
            ),
          )
        : undefined,
      reqDto.status ? eq(orders.status, reqDto.status) : undefined,
      reqDto.partnerId ? eq(orders.partnerId, reqDto.partnerId) : undefined,
      reqDto.assignedUserId
        ? eq(orders.assignedUserId, reqDto.assignedUserId)
        : undefined,
      reqDto.startDate ? gte(orders.dueDate, reqDto.startDate) : undefined,
      reqDto.endDate ? lte(orders.dueDate, reqDto.endDate) : undefined,
    );
    const orderBy = desc(orders.createdAt);

    // `orders` có 4 FK riêng biệt trỏ `users` — cần alias riêng cho mỗi FK, cùng khuôn `getOrder`.
    const assignedUserAlias = alias(users, 'assigned_user');
    const creatorAlias = alias(users, 'creator');
    const approverAlias = alias(users, 'approver');
    const rejecterAlias = alias(users, 'rejecter');

    const [entities, [{ total }]] = await Promise.all([
      this.db
        .select({
          ...getTableColumns(orders),
          expired: this.expiredSql(),
          totalVnd: toVndSql(orders.total).mapWith(Number).as('totalVnd'),
          partner: getTableColumns(businessPartners),
          partnerPerson: getTableColumns(partnerPeople),
          assignedUser: getTableColumns(assignedUserAlias),
          creatorBy: getTableColumns(creatorAlias),
          approverBy: getTableColumns(approverAlias),
          rejecterBy: getTableColumns(rejecterAlias),
        })
        .from(orders)
        .leftJoin(businessPartners, eq(businessPartners.id, orders.partnerId))
        .leftJoin(partnerPeople, eq(partnerPeople.id, orders.partnerPersonId))
        .leftJoin(
          assignedUserAlias,
          eq(assignedUserAlias.id, orders.assignedUserId),
        )
        .leftJoin(creatorAlias, eq(creatorAlias.id, orders.createdBy))
        .leftJoin(approverAlias, eq(approverAlias.id, orders.approvedBy))
        .leftJoin(rejecterAlias, eq(rejecterAlias.id, orders.rejectedBy))
        .where(where)
        .limit(reqDto.limit)
        .offset(reqDto.offset)
        .orderBy(orderBy),
      this.db.select({ total: count() }).from(orders).where(where),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(PageOrderResDto, entities, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, reqDto),
    );
  }

  /** Xuất Excel theo mẫu "Theo dõi đơn hàng" của khách: mỗi dòng hàng một dòng Excel, xem
   * `findOrderItemTrackings`. Tách riêng khỏi `getOrders` dù bộ lọc trông giống nhau — hai route
   * độc lập, sửa filter route nào chỉ route đó đổi. */
  async exportOrdersExcel(reqDto: ExportOrdersReqDto): Promise<StreamableFile> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
    const exportedOrders = reqDto.orderIds
      ? inArray(orders.id, reqDto.orderIds)
      : and(
          keyword
            ? or(
                unaccentILike(orders.code, keyword),
                unaccentILike(orders.buyerPoNo, keyword),
                exists(
                  this.db
                    .select({ one: sql`1` })
                    .from(businessPartners)
                    .where(
                      and(
                        eq(businessPartners.id, orders.partnerId),
                        or(
                          unaccentILike(businessPartners.name, keyword),
                          unaccentILike(businessPartners.code, keyword),
                        ),
                      ),
                    ),
                ),
                exists(
                  this.db
                    .select({ one: sql`1` })
                    .from(orderItems)
                    .innerJoin(items, eq(items.id, orderItems.itemId))
                    .where(
                      and(
                        eq(orderItems.orderId, orders.id),
                        or(
                          unaccentILike(items.name, keyword),
                          unaccentILike(items.code, keyword),
                        ),
                      ),
                    ),
                ),
              )
            : undefined,
          reqDto.status ? eq(orders.status, reqDto.status) : undefined,
          reqDto.partnerId ? eq(orders.partnerId, reqDto.partnerId) : undefined,
          reqDto.assignedUserId
            ? eq(orders.assignedUserId, reqDto.assignedUserId)
            : undefined,
          reqDto.startDate ? gte(orders.dueDate, reqDto.startDate) : undefined,
          reqDto.endDate ? lte(orders.dueDate, reqDto.endDate) : undefined,
        );
    const orderItemTrackings =
      await this.findOrderItemTrackings(exportedOrders);

    const buffer = await buildXlsxFromTemplate({
      template: await readFile(ORDER_TRACKING_TEMPLATE_PATH),
      firstDataRow: ORDER_TRACKING_FIRST_DATA_ROW,
      columns: ORDER_ITEM_TRACKING_COLUMNS,
      records: orderItemTrackings,
    });
    const fileName = `theo-doi-don-hang-${getFileTimestamp()}.xlsx`;

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  /**
   * Các dòng hàng của những đơn đã chọn, mới nhất trước, mỗi dòng đã quy tiền về VND.
   *
   * Rules:
   * - Bỏ dòng `CANCELLED`: dòng huỷ không nằm trong `subtotal` nên không thuộc phần theo dõi.
   * - Tiền quy VND bằng `exchangeRate` của đơn; đơn VND có rate = 1 (xem `enforceExchangeRate`).
   * - Dòng coi là đã giao khi SL xuất thật >= SL đặt; giao một phần vẫn là chưa giao. SL xuất lấy
   *   từ sổ kho (`issuedQuantityByOrderItemIdSubquery`), không từ trạng thái phiếu giao.
   * - Hoá đơn lấy từ phiếu giao `DELIVERED` đã xuất hoá đơn (`invoicesByOrderItemIdSubquery`).
   * - Vượt `MAX_EXPORT_ROWS` dòng hàng thì báo `E330`, không cắt im lặng.
   */
  private async findOrderItemTrackings(
    exportedOrders: SQL | undefined,
  ): Promise<OrderItemTracking[]> {
    const issuedByItem = issuedQuantityByOrderItemIdSubquery(this.db);
    const invoicesByItem = invoicesByOrderItemIdSubquery(this.db);

    const unitPriceVnd = toVndSql(orderItems.unitPrice);
    const lineTotalVnd = toVndSql(orderItems.lineTotal);
    const isFullyDelivered = sql<boolean>`coalesce(${issuedByItem.issuedQty}, 0) >= ${orderItems.quantity}`;

    const orderItemTrackings = await this.db
      .select({
        itemCode: items.code,
        buyerPoNo: orders.buyerPoNo,
        partnerCode: businessPartners.code,
        partnerName: businessPartners.name,
        itemName: items.name,
        unitName: units.name,
        orderedQuantity: orderItems.quantity,
        unitPriceVnd: unitPriceVnd.mapWith(Number),
        exchangeRate: orders.exchangeRate,
        discountPercent: orderItems.discountPercent,
        lineTotalVnd: lineTotalVnd.mapWith(Number),
        orderDate: orders.orderDate,
        dueDate: orders.dueDate,
        isFullyDelivered: isFullyDelivered.mapWith(Boolean),
        invoiceNumbers: invoicesByItem.invoiceNumbers,
        latestInvoiceDate: invoicesByItem.latestInvoiceDate,
        note: orderItems.note,
      })
      .from(orderItems)
      .innerJoin(orders, eq(orders.id, orderItems.orderId))
      .innerJoin(items, eq(items.id, orderItems.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .leftJoin(businessPartners, eq(businessPartners.id, orders.partnerId))
      .leftJoin(issuedByItem, eq(issuedByItem.orderItemId, orderItems.id))
      .leftJoin(invoicesByItem, eq(invoicesByItem.orderItemId, orderItems.id))
      .where(
        and(
          isNull(orders.deletedAt),
          exportedOrders,
          ne(orderItems.status, OrderItemStatus.CANCELLED),
        ),
      )
      .orderBy(
        desc(orders.createdAt),
        asc(orders.code),
        asc(orderItems.sortOrder),
        asc(orderItems.createdAt),
      )
      .limit(OrdersService.MAX_EXPORT_ROWS + 1);

    if (orderItemTrackings.length > OrdersService.MAX_EXPORT_ROWS) {
      throw new AppException(ErrorCode.E330, HttpStatus.UNPROCESSABLE_ENTITY);
    }

    return orderItemTrackings;
  }

  /** `expiredTrendCount` so "trễ hạn cách đây 1 tuần" với *trạng thái hôm nay*, không phải trạng
   * thái thật của dòng đó lúc 1 tuần trước — đơn trễ khi đó nhưng đã chuyển `CANCELLED` sẽ không
   * được tính, vì hệ thống không giữ lịch sử trạng thái. Xem mô tả từng field ở `OrderStatsResDto`. */
  async getOrderStats(): Promise<OrderStatsResDto> {
    // Lặp lại y hệt ở vài biểu thức bên dưới — mọi chỗ lặp phải giữ đúng nguyên văn để cùng trỏ
    // một khung thời gian, vì không có CTE ở đây để tính một lần.
    const thisMonth = sql`${vnTimestamp(orders.createdAt)} >= date_trunc('month', ${VN_NOW})`;
    const lastMonth = sql`${vnTimestamp(orders.createdAt)} >= date_trunc('month', ${VN_NOW}) - interval '1 month' and ${vnTimestamp(orders.createdAt)} < date_trunc('month', ${VN_NOW})`;
    // Mọi tổng dashboard phải cùng một đơn vị — cộng thẳng orders.total sẽ gộp đơn USD với đơn
    // VND. Đổi ra VND từng đơn trước khi aggregate.
    const totalVnd = toVndSql(orders.total);

    const [stats] = await this.db
      .select({
        totalOrders: count(),
        totalOrdersTrendPercent: sql<number | null>`round(
          case when count(*) filter (where ${lastMonth}) = 0 then null
            else (count(*) filter (where ${thisMonth})::numeric - count(*) filter (where ${lastMonth})::numeric)
                 / count(*) filter (where ${lastMonth}) * 100
          end, 1)`,
        totalValue: sql<number>`coalesce(sum(${totalVnd}), 0)`.mapWith(Number),
        totalValueTrendPercent: sql<number | null>`round(
          case when coalesce(sum(${totalVnd}) filter (where ${lastMonth}), 0) = 0 then null
            else (coalesce(sum(${totalVnd}) filter (where ${thisMonth}), 0)
                  - coalesce(sum(${totalVnd}) filter (where ${lastMonth}), 0))
                 / coalesce(sum(${totalVnd}) filter (where ${lastMonth}), 0) * 100
          end, 1)`,
        completedValue:
          sql<number>`coalesce(sum(${totalVnd}) filter (where ${orders.status} = ${OrderStatus.COMPLETED}), 0)`.mapWith(
            Number,
          ),
        completedValuePercentOfTotal: sql<number>`round(
          case when coalesce(sum(${totalVnd}), 0) = 0 then 0
            else coalesce(sum(${totalVnd}) filter (where ${orders.status} = ${OrderStatus.COMPLETED}), 0)
                 / sum(${totalVnd}) * 100
          end, 1)`.mapWith(Number),
        inProgress:
          sql<number>`count(*) filter (where ${orders.status} = ${OrderStatus.IN_PROGRESS})`.mapWith(
            Number,
          ),
        inProgressPercentOfTotal: sql<number>`round(
          case when count(*) = 0 then 0
            else count(*) filter (where ${orders.status} = ${OrderStatus.IN_PROGRESS})::numeric / count(*) * 100
          end, 1)`.mapWith(Number),
        expired:
          sql<number>`count(*) filter (where ${orders.dueDate}::timestamp < ${VN_NOW} and ${orders.status} not in (${OrderStatus.COMPLETED}, ${OrderStatus.CANCELLED}))`.mapWith(
            Number,
          ),
        expiredTrendCount: sql<number>`
          count(*) filter (where ${orders.dueDate}::timestamp < ${VN_NOW} and ${orders.status} not in (${OrderStatus.COMPLETED}, ${OrderStatus.CANCELLED}))
          - count(*) filter (where ${orders.dueDate}::timestamp < ${VN_NOW} - interval '7 days' and ${orders.status} not in (${OrderStatus.COMPLETED}, ${OrderStatus.CANCELLED}))
        `.mapWith(Number),
        completed:
          sql<number>`count(*) filter (where ${orders.status} = ${OrderStatus.COMPLETED})`.mapWith(
            Number,
          ),
        completedPercentOfTotal: sql<number>`round(
          case when count(*) = 0 then 0
            else count(*) filter (where ${orders.status} = ${OrderStatus.COMPLETED})::numeric / count(*) * 100
          end, 1)`.mapWith(Number),
      })
      .from(orders)
      .where(isNull(orders.deletedAt));

    return plainToInstance(OrderStatsResDto, stats, {
      excludeExtraneousValues: true,
    });
  }

  async getOrder(orderId: string): Promise<OrderResDto> {
    // `orders` có 4 FK riêng biệt trỏ `users` (assignedUser/creator/approver/rejecter) — mỗi FK
    // cần một alias `users` khác nhau để LEFT JOIN cùng lúc, cùng khuôn `creatorBy`/`posterBy` ở
    // `OutsourcingOrdersService.getOutsourcingOrder`.
    const assignedUserAlias = alias(users, 'assigned_user');
    const creatorAlias = alias(users, 'creator');
    const approverAlias = alias(users, 'approver');
    const rejecterAlias = alias(users, 'rejecter');

    const [[order], orderFileRows] = await Promise.all([
      this.db
        .select({
          ...getTableColumns(orders),
          expired: this.expiredSql(),
          totalVnd: toVndSql(orders.total).mapWith(Number).as('totalVnd'),
          partner: getTableColumns(businessPartners),
          partnerPerson: getTableColumns(partnerPeople),
          assignedUser: getTableColumns(assignedUserAlias),
          creatorBy: getTableColumns(creatorAlias),
          approverBy: getTableColumns(approverAlias),
          rejecterBy: getTableColumns(rejecterAlias),
        })
        .from(orders)
        .leftJoin(businessPartners, eq(businessPartners.id, orders.partnerId))
        .leftJoin(partnerPeople, eq(partnerPeople.id, orders.partnerPersonId))
        .leftJoin(
          assignedUserAlias,
          eq(assignedUserAlias.id, orders.assignedUserId),
        )
        .leftJoin(creatorAlias, eq(creatorAlias.id, orders.createdBy))
        .leftJoin(approverAlias, eq(approverAlias.id, orders.approvedBy))
        .leftJoin(rejecterAlias, eq(rejecterAlias.id, orders.rejectedBy))
        .where(and(eq(orders.id, orderId), isNull(orders.deletedAt))),
      this.db
        .select({
          ...getTableColumns(orderFiles),
          file: getTableColumns(files),
        })
        .from(orderFiles)
        .innerJoin(files, eq(files.id, orderFiles.fileId))
        .where(eq(orderFiles.orderId, orderId)),
    ]);

    if (!order) {
      throw new AppException(ErrorCode.E057, HttpStatus.NOT_FOUND);
    }

    return plainToInstance(
      OrderResDto,
      {
        ...order,
        files: orderFileRows,
      },
      { excludeExtraneousValues: true },
    );
  }

  /** Xuất PDF chi tiết 1 đơn hàng bán — subtotal/chiết khấu/VAT/phí vận chuyển/tổng tiền đọc
   * thẳng từ cột đã lưu trên `orders` (`OrdersService.recalculateTotals`), không tính lại.
   * Hai ô ký: NV kinh doanh là `assignedUserId` (ký ngày đặt đơn), Giám đốc là người duyệt đơn. */
  async exportOrderPdf(orderId: string): Promise<StreamableFile> {
    const approverAlias = alias(users, 'approver');
    const salesStaffAlias = alias(users, 'sales_staff');
    const [order] = await this.db
      .select({
        code: orders.code,
        buyerPoNo: orders.buyerPoNo,
        note: orders.note,
        paymentTerm: orders.paymentTerm,
        orderDate: orders.orderDate,
        dueDate: orders.dueDate,
        subtotal: orders.subtotal,
        discountAmount: orders.discountAmount,
        shippingFee: orders.shippingFee,
        vatPercent: orders.vatPercent,
        vatAmount: orders.vatAmount,
        total: orders.total,
        currency: orders.currency,
        approvedAt: orders.approvedAt,
        approverName: approverAlias.fullName,
        salesStaffName: salesStaffAlias.fullName,
        partnerPersonName: partnerPeople.name,
        partner: getTableColumns(businessPartners),
      })
      .from(orders)
      .leftJoin(businessPartners, eq(businessPartners.id, orders.partnerId))
      .leftJoin(partnerPeople, eq(partnerPeople.id, orders.partnerPersonId))
      .leftJoin(approverAlias, eq(approverAlias.id, orders.approvedBy))
      .leftJoin(salesStaffAlias, eq(salesStaffAlias.id, orders.assignedUserId))
      .where(and(eq(orders.id, orderId), isNull(orders.deletedAt)));

    if (!order) {
      throw new AppException(ErrorCode.E057, HttpStatus.NOT_FOUND);
    }

    const orderLines = await this.db
      .select({
        item: getTableColumns(items),
        unit: getTableColumns(units),
        quantity: orderItems.quantity,
        unitPrice: orderItems.unitPrice,
        lineTotal: orderItems.lineTotal,
        note: orderItems.note,
      })
      .from(orderItems)
      .innerJoin(items, eq(items.id, orderItems.itemId))
      .leftJoin(units, eq(units.id, items.unitId))
      .where(
        and(
          eq(orderItems.orderId, orderId),
          ne(orderItems.status, OrderItemStatus.CANCELLED),
        ),
      )
      .orderBy(asc(orderItems.sortOrder));

    const templateItems = orderLines.map((orderLine, index) => ({
      stt: index + 1,
      item_code: orderLine.item.code,
      item_name: orderLine.item.name,
      unit_name: orderLine.unit?.name ?? '',
      quantity: formatDecimal(orderLine.quantity),
      unit_price: formatDecimal(orderLine.unitPrice),
      line_total: formatDecimal(orderLine.lineTotal),
      note: orderLine.note ?? '',
    }));

    const context = {
      code: order.code,
      buyer_po_no: order.buyerPoNo ?? '',
      order_date: format(order.orderDate, 'dd/MM/yyyy', { in: vnZone }),
      due_date: order.dueDate
        ? format(order.dueDate, 'dd/MM/yyyy', { in: vnZone })
        : '',
      partner_name: order.partner?.name ?? '',
      partner_address: order.partner?.address ?? '',
      partner_tax_code: order.partner?.taxCode ?? '',
      partner_phone: order.partner?.phoneNumber ?? '',
      partner_person: order.partnerPersonName ?? '',
      partner_email: order.partner?.email ?? '',
      note: order.note ?? '',
      payment_term: order.paymentTerm
        ? ORDER_PAYMENT_TERM_LABELS[order.paymentTerm]
        : '',
      subtotal: formatDecimal(order.subtotal),
      has_discount: order.discountAmount > 0,
      discount_amount: formatDecimal(order.discountAmount),
      shipping_fee: formatDecimal(order.shippingFee),
      vat_percent: formatDecimal(order.vatPercent),
      vat_amount: formatDecimal(order.vatAmount),
      currency: order.currency,
      grand_total: formatDecimal(order.total),
      sales_staff_name: order.salesStaffName ?? '',
      sales_staff_date: format(order.orderDate, 'dd/MM/yyyy', { in: vnZone }),
      approver_name: order.approverName ?? '',
      approver_date: order.approvedAt
        ? format(order.approvedAt, 'dd/MM/yyyy', { in: vnZone })
        : '',
      items: templateItems,
    };

    const buffer = await this.pdfRendererService.render(
      FormTemplateType.ORDER,
      context,
    );

    const fileName = buildFormPdfFileName(FormTemplateType.ORDER, order.code);
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  /** Xuất PDF danh sách tổng hợp các đơn hàng bán đã chọn, hoặc mọi đơn khớp bộ lọc (tối đa
   * `MAX_SUMMARY_PDF_ORDERS`) — mỗi dòng là 1 đơn, không phải dòng sản phẩm. Số tiền/VAT/tổng tiền
   * đọc thẳng từ cột đã lưu trên từng `orders`, không tính lại. */
  async exportOrdersSummaryPdf(
    reqDto: ExportOrdersSummaryPdfReqDto,
    userId: string,
  ): Promise<StreamableFile> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
    const exportedOrders = reqDto.orderIds
      ? inArray(orders.id, reqDto.orderIds)
      : and(
          keyword
            ? or(
                unaccentILike(orders.code, keyword),
                unaccentILike(orders.buyerPoNo, keyword),
                exists(
                  this.db
                    .select({ one: sql`1` })
                    .from(businessPartners)
                    .where(
                      and(
                        eq(businessPartners.id, orders.partnerId),
                        or(
                          unaccentILike(businessPartners.name, keyword),
                          unaccentILike(businessPartners.code, keyword),
                        ),
                      ),
                    ),
                ),
                exists(
                  this.db
                    .select({ one: sql`1` })
                    .from(orderItems)
                    .innerJoin(items, eq(items.id, orderItems.itemId))
                    .where(
                      and(
                        eq(orderItems.orderId, orders.id),
                        or(
                          unaccentILike(items.name, keyword),
                          unaccentILike(items.code, keyword),
                        ),
                      ),
                    ),
                ),
              )
            : undefined,
          reqDto.status ? eq(orders.status, reqDto.status) : undefined,
          reqDto.partnerId ? eq(orders.partnerId, reqDto.partnerId) : undefined,
          reqDto.assignedUserId
            ? eq(orders.assignedUserId, reqDto.assignedUserId)
            : undefined,
          reqDto.startDate ? gte(orders.dueDate, reqDto.startDate) : undefined,
          reqDto.endDate ? lte(orders.dueDate, reqDto.endDate) : undefined,
        );

    const orderRows = await this.db
      .select({
        code: orders.code,
        orderDate: orders.orderDate,
        vatPercent: orders.vatPercent,
        vatAmount: orders.vatAmount,
        total: orders.total,
        partnerCode: businessPartners.code,
        partnerName: businessPartners.name,
        partnerAddress: businessPartners.address,
      })
      .from(orders)
      .leftJoin(businessPartners, eq(businessPartners.id, orders.partnerId))
      .where(and(isNull(orders.deletedAt), exportedOrders))
      .orderBy(asc(orders.orderDate))
      .limit(OrdersService.MAX_SUMMARY_PDF_ORDERS + 1);

    if (orderRows.length === 0) {
      throw new AppException(ErrorCode.E057, HttpStatus.NOT_FOUND);
    }
    if (orderRows.length > OrdersService.MAX_SUMMARY_PDF_ORDERS) {
      throw new AppException(ErrorCode.E330, HttpStatus.UNPROCESSABLE_ENTITY);
    }

    const [preparer] = await this.db
      .select({ fullName: users.fullName })
      .from(users)
      .where(eq(users.id, userId));

    let subtotal = 0;
    let vatAmount = 0;
    let grandTotal = 0;
    const templateOrders = orderRows.map((order, index) => {
      const amount = order.total - order.vatAmount;
      subtotal += amount;
      vatAmount += order.vatAmount;
      grandTotal += order.total;

      return {
        stt: index + 1,
        partner_code: order.partnerCode ?? '',
        partner_name: order.partnerName ?? '',
        partner_address: order.partnerAddress ?? '',
        code: order.code,
        amount: formatDecimal(amount),
        vat_percent: formatDecimal(order.vatPercent),
        grand_total: formatDecimal(order.total),
        note: '',
      };
    });

    const orderDates = orderRows.map((order) => order.orderDate);
    const context = {
      period_from: format(
        new Date(Math.min(...orderDates.map((date) => date.getTime()))),
        'dd/MM/yyyy',
        { in: vnZone },
      ),
      period_to: format(
        new Date(Math.max(...orderDates.map((date) => date.getTime()))),
        'dd/MM/yyyy',
        { in: vnZone },
      ),
      report_code: `BC-SO-${getFileTimestamp()}`,
      report_date: format(new Date(), 'dd/MM/yyyy', { in: vnZone }),
      subtotal: formatDecimal(subtotal),
      vat_amount: formatDecimal(vatAmount),
      grand_total: formatDecimal(grandTotal),
      amount_in_words: amountToWords(grandTotal, Currency.VND),
      creator_name: preparer?.fullName ?? '',
      creator_date: format(new Date(), 'dd/MM/yyyy', { in: vnZone }),
      orders: templateOrders,
    };

    const buffer = await this.pdfRendererService.render(
      FormTemplateType.ORDER_SUMMARY,
      context,
    );

    const fileName = buildFormPdfFileName(FormTemplateType.ORDER_SUMMARY);
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  async getOrderItems(orderId: string): Promise<OrderItemResDto[]> {
    await this.ensureOrderExists(orderId);

    const issuedByItem = issuedQuantityByOrderItemIdSubquery(this.db);

    const orderLines = await this.db
      .select({
        ...getTableColumns(orderItems),
        item: getTableColumns(items),
        unit: getTableColumns(units),
        imageFile: getTableColumns(files),
        issuedQty: sql<number>`coalesce(${issuedByItem.issuedQty}, 0)`.mapWith(
          Number,
        ),
        // null nếu đơn chưa duyệt/chưa lên LSX — có LSX thì đây là SL đã chốt (có thể đã sửa tay
        // khi còn PENDING), thuần hiển thị để so sánh với `quantity` gốc trên đơn, không dùng để
        // tính `remainingQty` (SL mục tiêu giao luôn là SL đặt gốc đã duyệt).
        productionQuantity: productionOrderItems.quantity,
        // Không kẹp sàn 0 — để lộ ra nếu dòng bị xuất vượt SL còn lại thay vì giấu đi (chưa bị
        // chặn ở tầng ghi, xem `docs/CODEMAPS/inventory.md`).
        remainingQty:
          sql<number>`${orderItems.quantity} - coalesce(${issuedByItem.issuedQty}, 0)`.mapWith(
            Number,
          ),
      })
      .from(orderItems)
      .innerJoin(items, eq(items.id, orderItems.itemId))
      .innerJoin(units, eq(units.id, items.unitId))
      .leftJoin(files, eq(files.id, items.imageFileId))
      .leftJoin(
        productionOrderItems,
        eq(productionOrderItems.orderItemId, orderItems.id),
      )
      .leftJoin(issuedByItem, eq(issuedByItem.orderItemId, orderItems.id))
      .where(eq(orderItems.orderId, orderId))
      .orderBy(asc(orderItems.sortOrder), asc(orderItems.createdAt));

    return plainToInstance(OrderItemResDto, orderLines, {
      excludeExtraneousValues: true,
    });
  }

  async createOrder(
    reqDto: CreateOrderReqDto,
    userId: string,
  ): Promise<OrderResDto> {
    if (reqDto.partnerId) {
      await this.ensureBusinessPartnerExists(reqDto.partnerId);
    }
    if (reqDto.partnerPersonId) {
      await this.ensurePartnerPersonBelongsToPartner(
        reqDto.partnerPersonId,
        reqDto.partnerId,
      );
    }
    if (reqDto.assignedUserId) {
      await this.ensureAssignedUserExists(reqDto.assignedUserId);
    }
    if (reqDto.items?.length) {
      await this.ensureItemsExist(reqDto.items.map((item) => item.itemId));
    }
    this.ensureStatusSettable(reqDto.status);
    this.ensureDueDateNotBeforeOrderDate(reqDto.orderDate, reqDto.dueDate);

    await this.filesService.linkFiles(reqDto.fileIds ?? []);

    const { items, fileIds, ...orderFields } = reqDto;
    const currency = orderFields.currency ?? Currency.VND;

    // Order, dòng, đính kèm và total dẫn xuất từ dòng phải vào cùng lúc — nếu không, insert dòng
    // lỗi sẽ để lại một order đã commit với `total = 0` không bao giờ được tính lại.
    const orderId = await this.db.transaction(async (tx) => {
      const code = await generateDocumentCode(tx, DocumentType.ORDER);
      const [order] = await tx
        .insert(orders)
        .values({
          ...orderFields,
          // Nhân viên kinh doanh mặc định là người tạo đơn nếu không chọn ai khác.
          assignedUserId: orderFields.assignedUserId ?? userId,
          exchangeRate: this.enforceExchangeRate(
            currency,
            orderFields.exchangeRate,
          ),
          code,
          status: reqDto.status ?? OrderStatus.DRAFT,
          createdBy: userId,
        })
        .returning();

      if (items?.length) {
        // `lineTotal` để mặc định của cột — `recalculateTotals` điền giá trị thật ngay sau.
        await tx
          .insert(orderItems)
          .values(items.map((item) => ({ ...item, orderId: order.id })));
      }
      if (fileIds?.length) {
        await tx
          .insert(orderFiles)
          .values(fileIds.map((fileId) => ({ orderId: order.id, fileId })));
      }

      await this.recalculateTotals(tx, order.id, currency);

      return order.id;
    });

    return this.getOrder(orderId);
  }

  async updateOrder(orderId: string, reqDto: UpdateOrderReqDto): Promise<void> {
    const existing = await this.ensureOrderExists(orderId);
    this.ensureOrderEditable(existing.status);

    if (reqDto.partnerId) {
      await this.ensureBusinessPartnerExists(reqDto.partnerId);
    }
    if (reqDto.partnerPersonId) {
      await this.ensurePartnerPersonBelongsToPartner(
        reqDto.partnerPersonId,
        reqDto.partnerId ?? existing.partnerId,
      );
    }
    if (reqDto.assignedUserId) {
      await this.ensureAssignedUserExists(reqDto.assignedUserId);
    }
    if (reqDto.items?.length) {
      await this.ensureItemsExist(reqDto.items.map((item) => item.itemId));
    }
    this.ensureStatusTransitionAllowed(existing.status, reqDto.status);
    // Chỉ kiểm khi request đụng tới một trong hai ngày: đơn cũ đã lệch ngày vẫn huỷ/đổi trạng thái được.
    if (reqDto.orderDate || reqDto.dueDate) {
      this.ensureDueDateNotBeforeOrderDate(
        reqDto.orderDate ?? existing.orderDate,
        reqDto.dueDate ?? existing.dueDate,
      );
    }
    if (reqDto.status === OrderStatus.PENDING_CONFIRMATION) {
      await this.ensureOrderHasNormalItems(orderId, reqDto.items);
    }
    if (reqDto.items !== undefined) {
      await this.ensureItemsNotLockedByProduction(orderId);
    }
    if (reqDto.status === OrderStatus.CANCELLED) {
      await this.ensureProductionOrderNotApproved(orderId);
    }

    await this.filesService.linkFiles(reqDto.fileIds ?? []);

    const { items, fileIds, ...orderFields } = reqDto;
    // So với currency hiện tại của dòng khi request không đụng tới `currency`.
    const currency = orderFields.currency ?? existing.currency;
    // Sửa một đơn đang REJECTED = làm lại từ đầu → tự về DRAFT, giữ nguyên rejectedBy/rejectedAt/
    // rejectionReason làm lịch sử. Request gửi `status` rõ ràng (vd CANCELLED) thì tôn trọng nó.
    const revertsToDraft =
      existing.status === OrderStatus.REJECTED && reqDto.status === undefined;
    // Đổi khách hàng mà không chọn lại người liên hệ → bỏ liên hệ cũ (thuộc khách hàng khác).
    const resetsPartnerPerson =
      reqDto.partnerId !== undefined &&
      reqDto.partnerId !== existing.partnerId &&
      reqDto.partnerPersonId === undefined;

    await this.db.transaction(async (tx) => {
      await tx
        .update(orders)
        .set({
          ...orderFields,
          exchangeRate: this.enforceExchangeRate(
            currency,
            orderFields.exchangeRate,
          ),
          ...(revertsToDraft && { status: OrderStatus.DRAFT }),
          ...(resetsPartnerPerson && { partnerPersonId: null }),
        })
        .where(eq(orders.id, orderId));

      // Khi huỷ đơn (status = CANCELLED), nếu LSX còn PENDING thì dọn để không mồ côi (xem E236).
      // Khi thay items, ensureItemsNotLockedByProduction ở trên đã chặn nếu đã có LSX.
      if (reqDto.status === OrderStatus.CANCELLED) {
        await tx
          .delete(productionOrders)
          .where(
            and(
              eq(productionOrders.orderId, orderId),
              eq(productionOrders.sourceType, ProductionOrderSourceType.ORDER),
            ),
          );
      }
      if (items !== undefined) {
        await this.replaceOrderItems(tx, orderId, items);
      }
      if (fileIds !== undefined) {
        await this.replaceFiles(tx, orderId, fileIds);
      }

      // Luôn tính lại kể cả khi không gửi `items`: riêng discountType/discountValue/vatPercent/
      // shippingFee cũng đủ đổi total header mà không đụng dòng nào.
      await this.recalculateTotals(tx, orderId, currency);
    });
  }

  /**
   * Chỉ ghi `buyerPoNo`, không qua `updateOrder` để đơn đã duyệt đổi được số PO mà không mở lại
   * các trường khác (mã hàng, số lượng, giá).
   *
   * Rules:
   * - Cùng khoá trạng thái với `updateOrder` (`ensureOrderEditable`).
   * - Mọi chứng từ đọc số PO qua `orders` nên chỉ ghi một cột; `purchase_requests.note` là lý do
   *   người dùng tự nhập, không đổi theo.
   */
  async updateOrderBuyerPo(
    orderId: string,
    reqDto: UpdateOrderBuyerPoReqDto,
  ): Promise<void> {
    const existing = await this.ensureOrderExists(orderId);
    this.ensureOrderEditable(existing.status);

    await this.db
      .update(orders)
      .set({ buyerPoNo: reqDto.buyerPoNo })
      .where(eq(orders.id, orderId));
  }

  /** Nơi duy nhất ghi `AWAITING_PRODUCTION` (xem `ensureStatusSettable`) — đồng thời sinh sẵn kế
   * hoạch sản xuất trong cùng transaction, để không có trạng thái "duyệt nửa vời" không kế hoạch. */
  async approveOrder(orderId: string, userId: string): Promise<void> {
    const existing = await this.ensureOrderExists(orderId);
    this.ensurePendingConfirmation(existing.status);
    // Đơn quay lại PENDING_CONFIRMATION rồi duyệt lại (qua PATCH không kèm items) mà LSX cũ đã
    // APPROVED thì seedPlan bên dưới xoá production_orders — cascade luôn Job/operations đang có
    // OQC restrict trỏ vào, ra 23503 thay vì lỗi nghiệp vụ rõ ràng.
    await this.ensureItemsNotLockedByProduction(orderId);

    const planItems =
      await this.productionOrdersService.getInitialPlanItems(orderId);
    if (!planItems.length) {
      throw new AppException(ErrorCode.E066, HttpStatus.UNPROCESSABLE_ENTITY);
    }

    await this.db.transaction(async (tx) => {
      // Điều kiện trạng thái nằm ngay trong UPDATE: hai người duyệt cùng lúc thì chỉ một bên ghi
      // được, bên kia ra E074 và `seedPlan` bên dưới không chạy lần hai.
      const [approvedOrder] = await tx
        .update(orders)
        .set({
          status: OrderStatus.AWAITING_PRODUCTION,
          approvedBy: userId,
          approvedAt: new Date(),
        })
        .where(
          and(
            eq(orders.id, orderId),
            eq(orders.status, OrderStatus.PENDING_CONFIRMATION),
          ),
        )
        .returning({ id: orders.id });

      if (!approvedOrder) {
        throw new AppException(ErrorCode.E074, HttpStatus.CONFLICT);
      }

      await this.productionOrdersService.seedPlan(
        tx,
        orderId,
        planItems,
        userId,
      );
    });
  }

  /** Sửa lại (không kèm `status`) mới tự về `DRAFT` — xem `updateOrder`. */
  async rejectOrder(
    orderId: string,
    reqDto: RejectOrderReqDto,
    userId: string,
  ): Promise<void> {
    const existing = await this.ensureOrderExists(orderId);
    this.ensurePendingConfirmation(existing.status);

    const [rejectedOrder] = await this.db
      .update(orders)
      .set({
        status: OrderStatus.REJECTED,
        rejectedBy: userId,
        rejectedAt: new Date(),
        rejectionReason: reqDto.reason,
      })
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.status, OrderStatus.PENDING_CONFIRMATION),
        ),
      )
      .returning({ id: orders.id });

    if (!rejectedOrder) {
      throw new AppException(ErrorCode.E074, HttpStatus.CONFLICT);
    }
  }

  /** Chốt đơn khi phần còn lại sẽ không giao nữa; đơn tự Hoàn thành do giao đủ nằm ở `closeOrdersIfFullyDelivered`. */
  async completeOrder(
    orderId: string,
    reqDto: CompleteOrderReqDto,
    userId: string,
  ): Promise<void> {
    await this.ensureOrderExists(orderId);

    const [completedOrder] = await this.db
      .update(orders)
      .set({
        status: OrderStatus.COMPLETED,
        completedAt: new Date(),
        completedBy: userId,
        completionReason: reqDto.reason,
      })
      .where(
        and(eq(orders.id, orderId), eq(orders.status, OrderStatus.IN_PROGRESS)),
      )
      .returning({ id: orders.id });

    if (!completedOrder) {
      throw new AppException(ErrorCode.E368, HttpStatus.CONFLICT);
    }
  }

  async deleteOrder(orderId: string): Promise<void> {
    const existing = await this.ensureOrderExists(orderId);
    this.ensureOrderDeletable(existing.status);

    await this.db
      .update(orders)
      .set({ deletedAt: new Date() })
      .where(eq(orders.id, orderId));
  }

  /** "Trễ hạn": tính lúc đọc, không lưu — dueDate quá hạn trên đơn chưa tới trạng thái cuối. Không
   * có `dueDate` thì không bao giờ trễ. Tính trong Postgres (`extras`), không lặp lại trong JS. */
  private expiredSql() {
    return sql<boolean>`${orders.dueDate} is not null
      and ${orders.status} not in (${OrderStatus.COMPLETED}, ${OrderStatus.CANCELLED})
      and ${orders.dueDate}::timestamp < ${VN_NOW}`.as('expired');
  }

  /** Đơn VND luôn có rate = 1 — `toVndSql` nhân `exchangeRate` để quy mọi đơn về
   * một đơn vị, nên một rate lệch trên đơn VND (bug client, input sai) sẽ âm thầm làm sai mọi tổng
   * dashboard. */
  private enforceExchangeRate(
    currency: Currency,
    exchangeRate: number | undefined,
  ): number | undefined {
    return currency === Currency.VND ? 1 : exchangeRate;
  }

  /** Tính lại mọi cột tiền do server sở hữu, từ `order_items`, hai câu SQL: refresh `lineTotal`
   * từng dòng, rồi gộp tổng các dòng không `CANCELLED` vào discount/VAT/total header. Bắt buộc
   * chạy trong cùng transaction với write vừa đụng `order_items` hoặc discount/VAT/shipping.
   *
   * Mọi số tiền làm tròn theo tiền tệ của đơn (`moneyDecimals`: VND 2, USD 4), kể cả số người dùng
   * nhập (đơn giá, chiết khấu theo số tiền, phí vận chuyển): cột lưu 4 số lẻ cho USD nên database
   * không tự làm tròn đơn VND. */
  private async recalculateTotals(
    tx: DbTransaction,
    orderId: string,
    currency: Currency,
  ): Promise<void> {
    const decimals = sql`${moneyDecimals(currency)}::int`;

    await tx.execute(sql`
      UPDATE order_items
      SET unit_price = round(unit_price, ${decimals}),
          line_total = round(quantity * round(unit_price, ${decimals}) * (1 - discount_percent / 100), ${decimals})
      WHERE order_id = ${orderId}
    `);

    const [{ subtotal, discount_amount: discountAmount, status }] =
      await tx.execute<{
        subtotal: string;
        discount_amount: string;
        status: OrderStatus;
      }>(sql`
      WITH agg AS (
        SELECT round(coalesce(sum(line_total), 0), ${decimals}) AS subtotal
        FROM order_items
        WHERE order_id = ${orderId} AND status <> 'CANCELLED'
      ),
      calc AS (
        SELECT a.subtotal,
               CASE WHEN o.discount_type = 'PERCENT'
                    THEN round(a.subtotal * o.discount_value / 100, ${decimals})
                    ELSE round(o.discount_value, ${decimals}) END AS discount_amount,
               o.vat_percent,
               round(o.shipping_fee, ${decimals}) AS shipping_fee
        FROM orders o CROSS JOIN agg a
        WHERE o.id = ${orderId}
      )
      UPDATE orders o
      SET subtotal        = c.subtotal,
          discount_value  = CASE WHEN o.discount_type = 'PERCENT'
                                 THEN o.discount_value
                                 ELSE c.discount_amount END,
          discount_amount = c.discount_amount,
          shipping_fee    = c.shipping_fee,
          vat_amount      = round((c.subtotal - c.discount_amount) * c.vat_percent / 100, ${decimals}),
          total           = c.subtotal - c.discount_amount
                            + round((c.subtotal - c.discount_amount) * c.vat_percent / 100, ${decimals})
                            + c.shipping_fee,
          updated_at      = now()
      FROM calc c
      WHERE o.id = ${orderId}
      RETURNING c.subtotal, c.discount_amount, o.status
    `);

    // Ném trong transaction của create/update nên cả ghi đơn lẫn dòng đều rollback. Đơn đã huỷ
    // không cần tổng hợp lệ — bỏ qua để vẫn huỷ được đơn có chiết khấu lớn hơn tạm tính cũ.
    if (
      status !== OrderStatus.CANCELLED &&
      Number(discountAmount) > Number(subtotal)
    ) {
      throw new AppException(ErrorCode.E327, HttpStatus.UNPROCESSABLE_ENTITY);
    }
  }

  /** Replace-all. Bắt buộc truyền `tx` để tránh ghi ra ngoài transaction. */
  private async replaceOrderItems(
    tx: DbTransaction,
    orderId: string,
    items: OrderItemReqDto[],
  ): Promise<void> {
    await tx.delete(orderItems).where(eq(orderItems.orderId, orderId));

    if (items.length) {
      // `lineTotal` để mặc định của cột — `recalculateTotals` điền giá trị thật ngay sau.
      await tx
        .insert(orderItems)
        .values(items.map((item) => ({ ...item, orderId })));
    }
  }

  /** Replace-all. Bắt buộc truyền `tx` để tránh ghi ra ngoài transaction. */
  private async replaceFiles(
    tx: DbTransaction,
    orderId: string,
    fileIds: string[],
  ): Promise<void> {
    await tx.delete(orderFiles).where(eq(orderFiles.orderId, orderId));

    if (fileIds.length) {
      await tx
        .insert(orderFiles)
        .values(fileIds.map((fileId) => ({ orderId, fileId })));
    }
  }

  private async ensureBusinessPartnerExists(partnerId: string): Promise<void> {
    const existing = await this.db.query.businessPartners.findFirst({
      columns: { id: true },
      where: { id: partnerId, deletedAt: { isNull: true } },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E059, HttpStatus.NOT_FOUND);
    }
  }

  private async ensurePartnerPersonBelongsToPartner(
    partnerPersonId: string,
    partnerId: string | null | undefined,
  ): Promise<void> {
    const existing = partnerId
      ? await this.db.query.partnerPeople.findFirst({
          columns: { id: true },
          where: { id: partnerPersonId, partnerId },
        })
      : undefined;

    if (!existing) {
      throw new AppException(ErrorCode.E275, HttpStatus.UNPROCESSABLE_ENTITY);
    }
  }

  private async ensureAssignedUserExists(
    assignedUserId: string,
  ): Promise<void> {
    const existing = await this.db.query.users.findFirst({
      columns: { id: true },
      where: { id: assignedUserId },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E060, HttpStatus.NOT_FOUND);
    }
  }

  private async ensureItemsExist(itemIds: string[]): Promise<void> {
    const uniqueIds = [...new Set(itemIds)];
    const found = await this.db.query.items.findMany({
      columns: { id: true, type: true },
      where: { id: { in: uniqueIds }, deletedAt: { isNull: true } },
    });

    if (found.length !== uniqueIds.length) {
      throw new AppException(ErrorCode.E061, HttpStatus.NOT_FOUND);
    }
    // Đơn hàng chỉ bán thành phẩm; vật tư SUPPLY lọt vào sẽ sinh LSX không có BOM để nổ.
    if (found.some((item) => item.type !== ItemType.FG)) {
      throw new AppException(ErrorCode.E341, HttpStatus.BAD_REQUEST);
    }
  }

  /** Chặn sửa `items` khi đơn này đã có hồ sơ LSX (kể cả PENDING hay APPROVED) — một khi đơn đã
   * duyệt sang `AWAITING_PRODUCTION`, cơ cấu mặt hàng đã chốt làm đầu vào sản xuất. Sửa items
   * lúc này sẽ làm mồ côi hoặc sai lệch kế hoạch sản xuất (E080). */
  private async ensureItemsNotLockedByProduction(
    orderId: string,
  ): Promise<void> {
    const existingPo = await this.db.query.productionOrders.findFirst({
      columns: { id: true },
      where: { orderId, sourceType: ProductionOrderSourceType.ORDER },
    });

    if (existingPo) {
      throw new AppException(ErrorCode.E080, HttpStatus.CONFLICT);
    }
  }

  /** Chặn huỷ đơn khi LSX của nó đã `APPROVED` — duyệt LSX là chốt kế hoạch một chiều (cùng lý do
   * `E080` ở trên), cascade-xoá lúc này có thể đụng ràng buộc `restrict` của OQC. LSX còn `PENDING`
   * không chặn — `updateOrder` tự xoá nó cùng transaction, xem nhánh xoá LSX của hàm đó. */
  private async ensureProductionOrderNotApproved(
    orderId: string,
  ): Promise<void> {
    const approved = await this.db.query.productionOrders.findFirst({
      columns: { id: true },
      where: {
        orderId,
        sourceType: ProductionOrderSourceType.ORDER,
        status: ProductionOrderStatus.APPROVED,
      },
    });

    if (approved) {
      throw new AppException(ErrorCode.E236, HttpStatus.CONFLICT);
    }
  }

  /** Khoá khi đơn đã tới trạng thái cuối (`COMPLETED`/`CANCELLED`, `E065`) hoặc đang chờ duyệt
   * (`PENDING_CONFIRMATION`, `E090`) — tránh đổi dữ liệu trong lúc Giám đốc đang xem để duyệt. Mọi
   * trạng thái khác vẫn sửa được. */
  private ensureOrderEditable(status: OrderStatus): void {
    if (status === OrderStatus.COMPLETED || status === OrderStatus.CANCELLED) {
      throw new AppException(ErrorCode.E065, HttpStatus.CONFLICT);
    }
    if (status === OrderStatus.PENDING_CONFIRMATION) {
      throw new AppException(ErrorCode.E090, HttpStatus.CONFLICT);
    }
  }

  /** Chỉ xoá được đơn chưa được duyệt (`DRAFT` hoặc `REJECTED`) — hẹp hơn `ensureOrderEditable`
   * (PATCH cho sửa ở nhiều trạng thái hơn), vì xoá là loại bỏ hẳn khỏi các luồng đang thấy, không
   * phải chỉnh sửa. */
  private ensureOrderDeletable(status: OrderStatus): void {
    if (status !== OrderStatus.DRAFT && status !== OrderStatus.REJECTED) {
      throw new AppException(ErrorCode.E264, HttpStatus.CONFLICT);
    }
  }

  /** `AWAITING_PRODUCTION`/`REJECTED` chỉ do `approveOrder`/`rejectOrder` ghi — `POST`/
   * `PATCH /orders` không được set thẳng, để duyệt/từ chối của Giám đốc không bị lách qua PATCH
   * status. Trạng thái khác tự do. */
  private ensureStatusSettable(status: OrderStatus | undefined): void {
    if (
      status === OrderStatus.AWAITING_PRODUCTION ||
      status === OrderStatus.REJECTED
    ) {
      throw new AppException(ErrorCode.E075, HttpStatus.BAD_REQUEST);
    }
  }

  /** Trạng thái đích mà `PATCH /orders` được đặt → các trạng thái nguồn hợp lệ. */
  private static readonly PATCHABLE_STATUS_SOURCES: Partial<
    Record<OrderStatus, readonly OrderStatus[]>
  > = {
    [OrderStatus.PENDING_CONFIRMATION]: [
      OrderStatus.DRAFT,
      OrderStatus.REJECTED,
    ],
    [OrderStatus.DRAFT]: [OrderStatus.REJECTED],
    [OrderStatus.CANCELLED]: [
      OrderStatus.DRAFT,
      OrderStatus.REJECTED,
      OrderStatus.AWAITING_PRODUCTION,
      OrderStatus.IN_PROGRESS,
    ],
  };

  /** Các trạng thái còn lại do duyệt, LSX hoặc giao hàng ghi, để PATCH không lách qua bước duyệt. */
  private ensureStatusTransitionAllowed(
    current: OrderStatus,
    requested: OrderStatus | undefined,
  ): void {
    if (requested === undefined || requested === current) return;
    const allowedSources = OrdersService.PATCHABLE_STATUS_SOURCES[requested];
    if (!allowedSources?.includes(current)) {
      throw new AppException(ErrorCode.E075, HttpStatus.BAD_REQUEST);
    }
  }

  /** `approveOrder`/`rejectOrder` chỉ hợp lệ từ `PENDING_CONFIRMATION`. */
  private ensurePendingConfirmation(status: OrderStatus): void {
    if (status !== OrderStatus.PENDING_CONFIRMATION) {
      throw new AppException(ErrorCode.E074, HttpStatus.CONFLICT);
    }
  }

  /** Đơn gửi duyệt phải có ít nhất một dòng `NORMAL` (`E066`): dòng trong request nếu có gửi `items`,
   * không thì dòng đang lưu. */
  private async ensureOrderHasNormalItems(
    orderId: string,
    requestedItems: OrderItemReqDto[] | undefined,
  ): Promise<void> {
    const hasNormalItem = requestedItems
      ? requestedItems.some(
          (item) =>
            (item.status ?? OrderItemStatus.NORMAL) === OrderItemStatus.NORMAL,
        )
      : Boolean(
          await this.db.query.orderItems.findFirst({
            columns: { id: true },
            where: { orderId, status: OrderItemStatus.NORMAL },
          }),
        );

    if (!hasNormalItem) {
      throw new AppException(ErrorCode.E066, HttpStatus.UNPROCESSABLE_ENTITY);
    }
  }

  /** Hạn giao không được trước ngày đặt (`E339`); đơn chưa có hạn giao thì bỏ qua. */
  private ensureDueDateNotBeforeOrderDate(
    orderDate: Date,
    dueDate: Date | null | undefined,
  ): void {
    if (dueDate && dueDate < orderDate) {
      throw new AppException(ErrorCode.E339, HttpStatus.UNPROCESSABLE_ENTITY);
    }
  }

  private async ensureOrderExists(orderId: string): Promise<{
    id: string;
    status: OrderStatus;
    currency: Currency;
    partnerId: string | null;
    orderDate: Date;
    dueDate: Date | null;
  }> {
    const existing = await this.db.query.orders.findFirst({
      columns: {
        id: true,
        status: true,
        currency: true,
        partnerId: true,
        orderDate: true,
        dueDate: true,
      },
      where: { id: orderId, deletedAt: { isNull: true } },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E057, HttpStatus.NOT_FOUND);
    }

    return existing;
  }
}
