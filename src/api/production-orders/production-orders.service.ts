import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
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

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { buildXlsxBuffer, XLSX_MIME } from '../../common/utils/excel.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { getFileTimestamp } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  businessPartners,
  items as itemsTable,
  orderItems,
  OrderItemStatus,
  orders,
  OrderStatus,
  productionOrderItems,
  productionOrderLogs,
  ProductionOrderLogAction,
  ncrs,
  productionOrders,
  ProductionOrderSourceType,
  ProductionOrderStatus,
  users,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { productTreeIdsQuery } from '../boms/product-structure.query.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { ProductionJobsService } from '../production-jobs/production-jobs.service.js';
import type { ExportProductionOrdersReq } from './schemas/export-production-orders.req.schema.js';
import type { GetProductionOrderLogsReq } from './schemas/get-production-order-logs.req.schema.js';
import type { GetProductionOrdersReq } from './schemas/get-production-orders.req.schema.js';
import type { UpdateProductionOrderNgAllowanceReq } from './schemas/update-production-order-ng-allowance.req.schema.js';
import type { UpdateProductionOrderNoteReq } from './schemas/update-production-order-note.req.schema.js';
import type { UpdateProductionOrderReq } from './schemas/update-production-order.req.schema.js';
import type { UpdateProductionOrderSignedFileReq } from './schemas/update-production-order-signed-file.req.schema.js';
import { FilesService } from '../files/files.service.js';
import { PRODUCTION_ORDER_EXPORT_COLUMNS } from './production-orders.export.js';
import { z } from 'zod';
import {
  productionOrderDetailResSchema,
  type ProductionOrderDetailRes,
} from './schemas/production-order-detail.res.schema.js';
import {
  productionOrderLogResSchema,
  type ProductionOrderLogRes,
} from './schemas/production-order-log.res.schema.js';
import {
  productionOrderResSchema,
  type ProductionOrderRes,
} from './schemas/production-order.res.schema.js';

interface PlanItem {
  orderItemId: string;
  itemId: string;
  quantity: number;
  orderQty: number;
  onHandQty: number;
  availableQty: number;
  fromStockQty: number;
}

/** "LSX": kế hoạch sản xuất của một PO đã duyệt, gồm `production_orders` (header) và
 * `production_order_items` (quyết định sản xuất, 1 dòng/dòng PO). Mỗi đơn có đúng 1 LSX thường
 * (`sourceType = ORDER`); LSX phụ sinh từ NCR do `NcrsService` tạo. Vòng đời và business rule:
 * `docs/CODEMAPS/production.md`. */
@Injectable()
export class ProductionOrdersService {
  private static readonly MAX_EXPORT_ROWS = 10_000;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly inventoryService: InventoryService,
    private readonly productionJobsService: ProductionJobsService,
    private readonly filesService: FilesService,
  ) {}

  async getProductionOrders(
    query: GetProductionOrdersReq,
  ): Promise<OffsetPaginatedDto<ProductionOrderRes>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    // Base table là `production_orders`: mọi LSX đều có `orderId`, nên inner join `orders` không bỏ
    // sót dòng nào. Một đơn có thể hiện nhiều dòng (LSX thường + LSX phụ NCR).
    const where = and(
      isNull(orders.deletedAt),
      keyword
        ? or(
            unaccentILike(orders.code, keyword),
            unaccentILike(productionOrders.code, keyword),
          )
        : undefined,
      query.partnerId ? eq(orders.partnerId, query.partnerId) : undefined,
      query.startDate ? gte(orders.dueDate, query.startDate) : undefined,
      query.endDate ? lte(orders.dueDate, query.endDate) : undefined,
      query.status ? eq(productionOrders.status, query.status) : undefined,
    );

    const [entities, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: productionOrders.id,
          code: productionOrders.code,
          productionOrderNote: productionOrders.note,
          status: productionOrders.status,
          sourceType: productionOrders.sourceType,
          ncrCode: ncrs.code,
          order: getTableColumns(orders),
          partner: getTableColumns(businessPartners),
        })
        .from(productionOrders)
        .innerJoin(orders, eq(orders.id, productionOrders.orderId))
        .leftJoin(businessPartners, eq(businessPartners.id, orders.partnerId))
        .leftJoin(ncrs, eq(ncrs.id, productionOrders.ncrId))
        .where(where)
        .orderBy(desc(productionOrders.createdAt), desc(orders.createdAt))
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db
        .select({ total: count() })
        .from(productionOrders)
        .innerJoin(orders, eq(orders.id, productionOrders.orderId))
        .where(where),
    ]);

    return new OffsetPaginatedDto(
      z.array(productionOrderResSchema).parse(
        entities.map(({ order, partner, ...productionOrder }) => ({
          ...productionOrder,
          order: { ...order, partner },
        })),
      ),
      new OffsetPaginationDto(total, query),
    );
  }

  /** Cắt im lặng ở `MAX_EXPORT_ROWS`, không báo lỗi khi vượt trần. Bộ lọc viết riêng, không dùng
   * chung với `getProductionOrders`, để sửa filter route nào chỉ route đó đổi. */
  async exportProductionOrders(
    query: ExportProductionOrdersReq,
  ): Promise<StreamableFile> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const where = and(
      isNull(orders.deletedAt),
      keyword
        ? or(
            unaccentILike(orders.code, keyword),
            unaccentILike(productionOrders.code, keyword),
          )
        : undefined,
      query.partnerId ? eq(orders.partnerId, query.partnerId) : undefined,
      query.startDate ? gte(orders.dueDate, query.startDate) : undefined,
      query.endDate ? lte(orders.dueDate, query.endDate) : undefined,
      query.status ? eq(productionOrders.status, query.status) : undefined,
    );

    const rows = await this.db
      .select({
        code: productionOrders.code,
        orderCode: orders.code,
        partnerName: businessPartners.name,
        orderDate: orders.orderDate,
        dueDate: orders.dueDate,
        status: productionOrders.status,
        note: orders.note,
        productionOrderNote: productionOrders.note,
        creatorName: users.fullName,
        createdAt: productionOrders.createdAt,
      })
      .from(productionOrders)
      .innerJoin(orders, eq(orders.id, productionOrders.orderId))
      .leftJoin(businessPartners, eq(businessPartners.id, orders.partnerId))
      .leftJoin(users, eq(users.id, productionOrders.createdBy))
      .where(where)
      .orderBy(desc(productionOrders.createdAt), desc(orders.createdAt))
      .limit(ProductionOrdersService.MAX_EXPORT_ROWS);

    const buffer = await buildXlsxBuffer(
      'Lệnh sản xuất',
      PRODUCTION_ORDER_EXPORT_COLUMNS,
      rows,
    );
    const fileName = `lenh-san-xuat-${getFileTimestamp()}.xlsx`;

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  /** Đọc kế hoạch đã lưu lúc duyệt PO, khoá theo `id` của `production_orders` (không qua `orders`);
   * không tính lại live qua `InventoryService`. */
  async getProductionOrdersById(
    productionOrdersId: string,
  ): Promise<ProductionOrderDetailRes> {
    const productionOrder = await this.db.query.productionOrders.findFirst({
      where: { id: productionOrdersId },
      with: {
        order: { with: { partner: true } },
        ncr: { columns: { code: true } },
        jobs: { columns: { usesNgThreshold: true } },
        items: {
          with: {
            item: {
              with: {
                unit: true,
                imageFile: true,
                files: { with: { file: true } },
              },
            },
          },
        },
        signedFile: true,
      },
    });
    if (!productionOrder) {
      throw new AppException(ErrorCode.E081, HttpStatus.NOT_FOUND);
    }

    return productionOrderDetailResSchema.parse({
      ...productionOrder,
      // LSX chưa duyệt sẽ sinh Job theo luật ngưỡng NG; LSX phụ của NCR sinh Job làm lại, luật cũ.
      usesNgThreshold:
        productionOrder.sourceType !== ProductionOrderSourceType.NCR &&
        productionOrder.jobs.every((job) => job.usesNgThreshold),
      ncrCode: productionOrder.ncr?.code ?? null,
      productionOrderNote: productionOrder.note,
      items: productionOrder.items.map((item) => ({
        ...item,
        revision: item.item?.revision,
      })),
    });
  }

  /** Sửa tay số lượng sản xuất từng dòng, chỉ khi LSX còn `PENDING` (`E084`).
   *
   * Rules:
   * - Partial: chỉ dòng gửi lên bị ghi.
   * - Chỉ tính lại `fromStockQty`, không refresh tồn kho (`docs/CODEMAPS/production.md`).
   * - NG (`ngPercent` hoặc `ngQuantity`, chỉ một) chỉ ảnh hưởng Job tạo sau khi duyệt, nên khoá
   *   cùng SL khi LSX hết `PENDING`; không gửi thì giữ giá trị cũ.
   */
  async updateProductionOrder(
    productionOrdersId: string,
    body: UpdateProductionOrderReq,
    userId: string,
  ): Promise<ProductionOrderDetailRes> {
    const productionOrder = await this.db.query.productionOrders.findFirst({
      columns: { id: true, status: true },
      where: { id: productionOrdersId },
      with: {
        order: { columns: { deletedAt: true, status: true } },
        items: {
          columns: {
            id: true,
            orderItemId: true,
            orderQty: true,
            quantity: true,
            ngPercent: true,
            ngQuantity: true,
            itemId: true,
          },
        },
      },
    });
    if (!productionOrder) {
      throw new AppException(ErrorCode.E081, HttpStatus.NOT_FOUND);
    }
    const order = productionOrder.order;
    if (order.deletedAt) {
      throw new AppException(ErrorCode.E057, HttpStatus.NOT_FOUND);
    }
    if (order.status !== OrderStatus.AWAITING_PRODUCTION) {
      throw new AppException(ErrorCode.E076, HttpStatus.CONFLICT);
    }
    if (productionOrder.status !== ProductionOrderStatus.PENDING) {
      throw new AppException(ErrorCode.E084, HttpStatus.CONFLICT);
    }

    const rowByOrderItemId = new Map(
      productionOrder.items.map((row) => [row.orderItemId, row]),
    );
    const updates = body.items.map((item) => {
      const row = rowByOrderItemId.get(item.orderItemId);
      if (!row) {
        throw new AppException(ErrorCode.E078, HttpStatus.BAD_REQUEST);
      }
      return {
        id: row.id,
        itemId: row.itemId,
        oldQuantity: row.quantity,
        quantity: item.quantity,
        oldNgText: formatAcceptedNg(row),
        ng: resolveAcceptedNg(item, row),
        fromStockQty: Math.max(0, row.orderQty - item.quantity),
      };
    });

    if (updates.length) {
      // Tên item chỉ để dựng nội dung log; 1 query gộp thay vì mỗi dòng một query.
      const itemIds = [...new Set(updates.map((update) => update.itemId))];
      const itemRows = await this.db
        .select({ id: itemsTable.id, name: itemsTable.name })
        .from(itemsTable)
        .where(inArray(itemsTable.id, itemIds));
      const nameByItemId = new Map(
        itemRows.map((item) => [item.id, item.name]),
      );
      const content = `Cập nhật SL sản xuất: ${updates
        .map((update) => {
          const line = `${nameByItemId.get(update.itemId) ?? update.itemId} ${update.oldQuantity} → ${update.quantity}`;
          const ngText = formatAcceptedNg(update.ng);

          return ngText === update.oldNgText
            ? line
            : `${line} (NG ${update.oldNgText} → ${ngText})`;
        })
        .join('; ')}`;

      await this.db.transaction(async (tx) => {
        await this.lockPendingProductionOrder(
          tx,
          productionOrdersId,
          ErrorCode.E084,
        );
        for (const update of updates) {
          await tx
            .update(productionOrderItems)
            .set({
              quantity: update.quantity,
              ...update.ng,
              fromStockQty: update.fromStockQty,
            })
            .where(eq(productionOrderItems.id, update.id));
        }
        await this.logAction(
          tx,
          productionOrdersId,
          ProductionOrderLogAction.QUANTITY_UPDATED,
          content,
          userId,
        );
      });
    }

    return this.getProductionOrdersById(productionOrdersId);
  }

  /** Chỉ hợp lệ khi LSX đang `PENDING` và PO gốc vẫn `AWAITING_PRODUCTION`.
   *
   * Rules:
   * - Cùng transaction: đẩy PO gốc sang `IN_PROGRESS`, sinh Job cho mỗi item có SL > 0; không có
   *   dòng nào thì LSX `COMPLETED` luôn (`docs/CODEMAPS/production.md`, State flows).
   * - Không lập phiếu xuất kho, không kiểm lại tồn kho lúc duyệt.
   * - Sản phẩm sinh Job hoặc lồng trong BOM của nó chưa xác nhận BOM thì chặn (`E373`).
   */
  async approveProductionOrder(
    productionOrdersId: string,
    userId: string,
  ): Promise<ProductionOrderDetailRes> {
    const [productionOrder] = await this.db
      .select({
        id: productionOrders.id,
        code: productionOrders.code,
        orderId: productionOrders.orderId,
        status: productionOrders.status,
        orderStatus: orders.status,
        orderDeletedAt: orders.deletedAt,
      })
      .from(productionOrders)
      .innerJoin(orders, eq(orders.id, productionOrders.orderId))
      .where(eq(productionOrders.id, productionOrdersId));
    if (!productionOrder) {
      throw new AppException(ErrorCode.E081, HttpStatus.NOT_FOUND);
    }
    if (productionOrder.orderDeletedAt) {
      throw new AppException(ErrorCode.E057, HttpStatus.NOT_FOUND);
    }
    if (productionOrder.status !== ProductionOrderStatus.PENDING) {
      throw new AppException(ErrorCode.E083, HttpStatus.CONFLICT);
    }
    if (productionOrder.orderStatus !== OrderStatus.AWAITING_PRODUCTION) {
      throw new AppException(ErrorCode.E076, HttpStatus.CONFLICT);
    }

    await this.db.transaction(async (tx) => {
      // Khoá dòng LSX rồi mới đọc kế hoạch: hai lần duyệt đồng thời không sinh Job hai lần, và một
      // lần sửa SL xen giữa không làm Job lệch số liệu đã duyệt.
      await this.lockPendingProductionOrder(
        tx,
        productionOrdersId,
        ErrorCode.E083,
      );

      // Gộp SL theo item cho Job — chỉ giữ SL > 0 (khớp `chk_production_jobs_quantity`), theo số
      // liệu đã lưu (kể cả đã sửa tay qua `updateProductionOrder`).
      const planRows = await tx
        .select({
          itemId: productionOrderItems.itemId,
          quantity: productionOrderItems.quantity,
        })
        .from(productionOrderItems)
        .where(eq(productionOrderItems.productionOrderId, productionOrdersId));
      const quantityByItem = new Map<string, number>();
      for (const row of planRows) {
        if (row.quantity > 0) {
          quantityByItem.set(
            row.itemId,
            (quantityByItem.get(row.itemId) ?? 0) + row.quantity,
          );
        }
      }

      await this.ensureBomsConfirmed(tx, [...quantityByItem.keys()]);

      const jobCount = quantityByItem.size;
      const targetStatus =
        jobCount > 0
          ? ProductionOrderStatus.APPROVED
          : ProductionOrderStatus.COMPLETED;

      // Mã đã cấp từ `seedPlan`; chỉ sinh ở đây cho dòng PENDING cũ chưa có mã.
      const code =
        productionOrder.code ??
        (await generateDocumentCode(tx, DocumentType.PRODUCTION_ORDER));
      await tx
        .update(productionOrders)
        .set({
          status: targetStatus,
          code,
          approvedBy: userId,
          approvedAt: new Date(),
        })
        .where(eq(productionOrders.id, productionOrdersId));
      const startedOrders = await tx
        .update(orders)
        .set({ status: OrderStatus.IN_PROGRESS })
        .where(
          and(
            eq(orders.id, productionOrder.orderId),
            eq(orders.status, OrderStatus.AWAITING_PRODUCTION),
          ),
        )
        .returning({ id: orders.id });
      if (!startedOrders.length) {
        throw new AppException(ErrorCode.E076, HttpStatus.CONFLICT);
      }
      if (jobCount > 0) {
        await this.productionJobsService.createJobs(
          tx,
          { id: productionOrdersId, code },
          quantityByItem,
          userId,
        );
      }

      const content =
        jobCount > 0
          ? `Duyệt LSX ${code}, sinh ${jobCount} Job`
          : `Duyệt LSX ${code} (100% xuất từ kho, tự động hoàn thành LSX)`;
      await this.logAction(
        tx,
        productionOrdersId,
        jobCount > 0
          ? ProductionOrderLogAction.APPROVED
          : ProductionOrderLogAction.COMPLETED,
        content,
        userId,
      );
    });

    return this.getProductionOrdersById(productionOrdersId);
  }

  /** Đề xuất SX ban đầu cho mọi dòng `NORMAL` của một PO tại lúc duyệt. Chỉ đọc: gọi trước khi
   * `OrdersService.approveOrder` mở transaction, rồi kết quả mới được `seedPlan` ghi. */
  async getInitialPlanItems(orderId: string): Promise<PlanItem[]> {
    // Chỉ dòng `NORMAL`; dòng `CANCELLED` không cần sản xuất.
    const normalOrderItems = await this.db
      .select({
        id: orderItems.id,
        itemId: orderItems.itemId,
        quantity: orderItems.quantity,
      })
      .from(orderItems)
      .where(
        and(
          eq(orderItems.orderId, orderId),
          eq(orderItems.status, OrderItemStatus.NORMAL),
        ),
      );
    if (!normalOrderItems.length) {
      return [];
    }

    const itemIds = [...new Set(normalOrderItems.map((item) => item.itemId))];
    // Truyền `orderId` làm `excludeOrderId`: PO đang xét đã tự giữ chỗ trong `reserved`, phải loại
    // chính nó ra để không trừ nhu cầu của nó hai lần.
    const stockByItem = await this.inventoryService.getStockLevels(
      itemIds,
      orderId,
    );

    return normalOrderItems.map((item) => {
      // Item chưa từng có phiếu kho nào → coi như tồn 0, không phải lỗi.
      const stock = stockByItem.get(item.itemId) ?? {
        onHand: 0,
        reserved: 0,
      };
      // Khả dụng = Tồn TP − đã giữ chỗ (của các đơn khác).
      const available = stock.onHand - stock.reserved;
      // Đề xuất SX: Khả dụng đủ thì chỉ SX phần thiếu; Khả dụng âm (đã hụt sẵn) thì SX đủ cả SL PO.
      const suggested =
        available >= 0 ? Math.max(0, item.quantity - available) : item.quantity;

      return {
        orderItemId: item.id,
        itemId: item.itemId,
        quantity: suggested,
        orderQty: item.quantity,
        onHandQty: stock.onHand,
        availableQty: available,
        // Lấy từ tồn: phần SL PO không nằm trong Đề xuất SX, coi như đáp ứng bằng tồn có sẵn.
        fromStockQty: Math.max(0, item.quantity - suggested),
      };
    });
  }

  /** LSX thường của một đơn — loại trừ LSX phụ sinh từ NCR cùng `orderId`. */
  private orderLsxCondition(orderId: string) {
    return and(
      eq(productionOrders.orderId, orderId),
      eq(productionOrders.sourceType, ProductionOrderSourceType.ORDER),
    );
  }

  /** Ghi header (`PENDING`) và các dòng quyết định sản xuất, replace-all theo `orderId` (chỉ LSX
   * thường): duyệt lại một PO ghi đè kế hoạch cũ mà không đụng unique constraint. Chạy trong
   * transaction của `OrdersService.approveOrder`. */
  async seedPlan(
    tx: DbTransaction,
    orderId: string,
    items: PlanItem[],
    userId: string,
  ): Promise<void> {
    const [previous] = await tx
      .select({ code: productionOrders.code })
      .from(productionOrders)
      .where(this.orderLsxCondition(orderId));
    await tx.delete(productionOrders).where(this.orderLsxCondition(orderId));

    // Mã LSX cấp ngay khi sinh kế hoạch; duyệt lại giữ nguyên mã cũ.
    const code =
      previous?.code ??
      (await generateDocumentCode(tx, DocumentType.PRODUCTION_ORDER));
    const [createdProductionOrders] = await tx
      .insert(productionOrders)
      .values({ orderId, code, createdBy: userId })
      .returning({ id: productionOrders.id });

    if (items.length) {
      await tx.insert(productionOrderItems).values(
        items.map((item) => ({
          productionOrderId: createdProductionOrders.id,
          orderItemId: item.orderItemId,
          itemId: item.itemId,
          quantity: item.quantity,
          orderQty: item.orderQty,
          onHandQty: item.onHandQty,
          availableQty: item.availableQty,
          fromStockQty: item.fromStockQty,
        })),
      );
    }

    await this.logAction(
      tx,
      createdProductionOrders.id,
      ProductionOrderLogAction.CREATED,
      `Tạo LSX (${items.length} dòng quyết định sản xuất)`,
      userId,
    );
  }

  /** `performedBy` null nếu user đã bị xoá (FK `ON DELETE SET NULL`); `E081` nếu không có LSX. */
  async getProductionOrderLogs(
    productionOrdersId: string,
    query: GetProductionOrderLogsReq,
  ): Promise<OffsetPaginatedDto<ProductionOrderLogRes>> {
    const exists = await this.db.query.productionOrders.findFirst({
      columns: { id: true },
      where: { id: productionOrdersId },
    });
    if (!exists) {
      throw new AppException(ErrorCode.E081, HttpStatus.NOT_FOUND);
    }

    const [logs, [{ total }]] = await Promise.all([
      this.db.query.productionOrderLogs.findMany({
        where: { productionOrderId: productionOrdersId },
        with: { performerBy: true },
        orderBy: { createdAt: 'desc' },
        limit: query.limit,
        offset: getOffset(query),
      }),
      this.db
        .select({ total: count() })
        .from(productionOrderLogs)
        .where(eq(productionOrderLogs.productionOrderId, productionOrdersId)),
    ]);

    return new OffsetPaginatedDto(
      z.array(productionOrderLogResSchema).parse(logs),
      new OffsetPaginationDto(total, query),
    );
  }

  /** Cập nhật hoặc xoá file LSX đã ký (scan/PDF); cho phép ở mọi trạng thái LSX. */
  async updateProductionOrderSignedFile(
    productionOrdersId: string,
    body: UpdateProductionOrderSignedFileReq,
    userId: string,
  ): Promise<ProductionOrderDetailRes> {
    const productionOrder = await this.db.query.productionOrders.findFirst({
      columns: { id: true, code: true },
      where: { id: productionOrdersId },
    });
    if (!productionOrder) {
      throw new AppException(ErrorCode.E081, HttpStatus.NOT_FOUND);
    }

    if (body.signedFileId) {
      await this.filesService.linkFiles([body.signedFileId]);
    }

    await this.db.transaction(async (tx) => {
      await tx
        .update(productionOrders)
        .set({ signedFileId: body.signedFileId ?? null })
        .where(eq(productionOrders.id, productionOrdersId));

      const logContent = body.signedFileId
        ? 'Đã tải lên và lưu file LSX đã ký'
        : 'Đã xóa file LSX đã ký';

      await this.logAction(
        tx,
        productionOrdersId,
        ProductionOrderLogAction.SIGNED_FILE_UPDATED,
        logContent,
        userId,
      );
    });

    return this.getProductionOrdersById(productionOrdersId);
  }

  /** Sửa được ở mọi trạng thái LSX (khác `updateProductionOrder`, chỉ `PENDING`): ghi chú nội bộ,
   * không đụng số liệu sản xuất. */
  async updateProductionOrderNote(
    productionOrdersId: string,
    body: UpdateProductionOrderNoteReq,
    userId: string,
  ): Promise<void> {
    const exists = await this.db.query.productionOrders.findFirst({
      columns: { id: true },
      where: { id: productionOrdersId },
    });
    if (!exists) {
      throw new AppException(ErrorCode.E081, HttpStatus.NOT_FOUND);
    }

    await this.db.transaction(async (tx) => {
      await tx
        .update(productionOrders)
        .set({ note: body.note })
        .where(eq(productionOrders.id, productionOrdersId));

      await this.logAction(
        tx,
        productionOrdersId,
        ProductionOrderLogAction.NOTE_UPDATED,
        'Cập nhật ghi chú LSX',
        userId,
      );
    });
  }

  async updateProductionOrderNgAllowance(
    productionOrdersId: string,
    body: UpdateProductionOrderNgAllowanceReq,
    userId: string,
  ): Promise<void> {
    if (body.percent !== null && body.quantity !== null) {
      throw new AppException(ErrorCode.E369, HttpStatus.BAD_REQUEST);
    }

    const productionOrder = await this.db.query.productionOrders.findFirst({
      columns: { id: true, status: true },
      where: { id: productionOrdersId },
    });
    if (!productionOrder) {
      throw new AppException(ErrorCode.E081, HttpStatus.NOT_FOUND);
    }
    if (productionOrder.status === ProductionOrderStatus.COMPLETED) {
      throw new AppException(ErrorCode.E370, HttpStatus.CONFLICT);
    }

    await this.db.transaction(async (tx) => {
      await tx
        .update(productionOrders)
        .set({
          allowedNgPercent: body.percent,
          allowedNgQuantity: body.quantity,
        })
        .where(eq(productionOrders.id, productionOrdersId));

      await this.logAction(
        tx,
        productionOrdersId,
        ProductionOrderLogAction.NG_ALLOWANCE_UPDATED,
        describeNgAllowance(body),
        userId,
      );
    });
  }

  /** BOM chuyển từ Part chưa được rà thì vật tư còn tạm ở công đoạn 1, Job sinh ra sẽ lãnh sai
   * công đoạn. `details` liệt kê mã kèm revision như `E255`. */
  private async ensureBomsConfirmed(
    tx: DbTransaction,
    productIds: string[],
  ): Promise<void> {
    if (!productIds.length) return;

    const unconfirmedProducts = await tx
      .select({
        label: sql<string>`${itemsTable.code} || ' ' || ${itemsTable.revision}`,
      })
      .from(itemsTable)
      .where(
        and(
          sql`${itemsTable.id} IN ${productTreeIdsQuery(productIds)}`,
          eq(itemsTable.isBomConfirmed, false),
        ),
      )
      .orderBy(itemsTable.code, itemsTable.revision);

    if (unconfirmedProducts.length) {
      throw new AppException(ErrorCode.E373, HttpStatus.CONFLICT, undefined, [
        {
          property: 'products',
          code: ErrorCode.E373,
          message: unconfirmedProducts
            .map((product) => product.label)
            .join(', '),
        },
      ]);
    }
  }

  /** Khoá dòng LSX (`FOR UPDATE`) và đòi còn `PENDING`; trạng thái khác thì ném `notPendingError`. */
  private async lockPendingProductionOrder(
    tx: DbTransaction,
    productionOrderId: string,
    notPendingError: ErrorCode,
  ): Promise<void> {
    const [lockedProductionOrder] = await tx
      .select({ status: productionOrders.status })
      .from(productionOrders)
      .where(eq(productionOrders.id, productionOrderId))
      .for('update');

    if (!lockedProductionOrder) {
      throw new AppException(ErrorCode.E081, HttpStatus.NOT_FOUND);
    }
    if (lockedProductionOrder.status !== ProductionOrderStatus.PENDING) {
      throw new AppException(notPendingError, HttpStatus.CONFLICT);
    }
  }

  /** Luôn gọi trong transaction của hành động đang log, để log và hành động cùng commit hoặc cùng
   * rollback. */
  private async logAction(
    tx: DbTransaction,
    productionOrderId: string,
    action: ProductionOrderLogAction,
    content: string,
    userId: string,
  ): Promise<void> {
    await tx.insert(productionOrderLogs).values({
      productionOrderId,
      action,
      // Phòng vượt varchar(1000) — Postgres throw thay vì tự cắt bớt.
      content: content.slice(0, 1000),
      performedBy: userId,
    });
  }
}

function describeNgAllowance({
  percent,
  quantity,
}: UpdateProductionOrderNgAllowanceReq): string {
  if (percent !== null) {
    return `Đặt mức NG cho phép ${percent}% SL kế hoạch mỗi công đoạn`;
  }
  if (quantity !== null) {
    return `Đặt mức NG cho phép ${quantity} SL mỗi công đoạn`;
  }

  return 'Bỏ mức NG cho phép';
}

type AcceptedNg = { ngPercent: number; ngQuantity: number | null };

/** NG mới của dòng: gửi `ngPercent` hoặc `ngQuantity` thì ghi cái đó và xoá cái kia; không gửi thì
 * giữ nguyên. */
function resolveAcceptedNg(
  item: UpdateProductionOrderReq['items'][number],
  current: AcceptedNg,
): AcceptedNg {
  if (item.ngQuantity !== undefined) {
    return { ngPercent: 0, ngQuantity: item.ngQuantity };
  }
  if (item.ngPercent !== undefined) {
    return { ngPercent: item.ngPercent, ngQuantity: null };
  }

  return { ngPercent: current.ngPercent, ngQuantity: current.ngQuantity };
}

function formatAcceptedNg({ ngPercent, ngQuantity }: AcceptedNg): string {
  return ngQuantity === null ? `${ngPercent}%` : `${ngQuantity} SL`;
}
