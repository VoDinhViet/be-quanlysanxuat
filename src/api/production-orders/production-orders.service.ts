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
  type SQL,
} from 'drizzle-orm';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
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
import {
  balanceByItemSubquery,
  openOrderDemandByItemSubquery,
} from '../inventory/inventory.query.js';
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

const NO_STOCK = { onHand: 0, available: 0 };

@Injectable()
export class ProductionOrdersService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly inventoryService: InventoryService,
    private readonly productionJobsService: ProductionJobsService,
    private readonly filesService: FilesService,
  ) {}

  async getProductionOrders(
    query: GetProductionOrdersReq,
  ): Promise<OffsetPaginatedDto<ProductionOrderRes>> {
    const where = this.buildProductionOrderFilter(query);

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

  async exportProductionOrders(
    query: ExportProductionOrdersReq,
  ): Promise<StreamableFile> {
    const where = this.buildProductionOrderFilter(query);

    const exportedProductionOrders = await this.db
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
      .limit(EXPORT_ROW_LIMIT + 1);
    ensureExportWithinLimit(exportedProductionOrders.length);

    const buffer = await buildXlsxBuffer(
      'Lệnh sản xuất',
      PRODUCTION_ORDER_EXPORT_COLUMNS,
      exportedProductionOrders,
    );
    const fileName = `lenh-san-xuat-${getFileTimestamp()}.xlsx`;

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${fileName}"`,
    });
  }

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

    let planItems = productionOrder.items;
    if (productionOrder.status === ProductionOrderStatus.PENDING) {
      planItems = await this.withCurrentStock(
        planItems,
        productionOrder.orderId,
      );
    }

    return productionOrderDetailResSchema.parse({
      ...productionOrder,
      usesNgThreshold:
        productionOrder.sourceType !== ProductionOrderSourceType.NCR &&
        productionOrder.jobs.every((job) => job.usesNgThreshold),
      ncrCode: productionOrder.ncr?.code ?? null,
      productionOrderNote: productionOrder.note,
      items: planItems.map((item) => ({
        ...item,
        revision: item.item?.revision,
      })),
    });
  }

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
      await this.lockPendingProductionOrder(
        tx,
        productionOrdersId,
        ErrorCode.E083,
      );
      await this.storeCurrentStock(
        tx,
        productionOrdersId,
        productionOrder.orderId,
      );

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

      const jobCount = quantityByItem.size;
      const targetStatus =
        jobCount > 0
          ? ProductionOrderStatus.APPROVED
          : ProductionOrderStatus.COMPLETED;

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

  async getInitialPlanItems(orderId: string): Promise<PlanItem[]> {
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
    const stockByItem = await this.inventoryService.getStockLevels(
      itemIds,
      orderId,
    );

    return normalOrderItems.map((item) => {
      const { onHand, available } = stockByItem.get(item.itemId) ?? NO_STOCK;
      const suggested =
        available >= 0 ? Math.max(0, item.quantity - available) : item.quantity;

      return {
        orderItemId: item.id,
        itemId: item.itemId,
        quantity: suggested,
        orderQty: item.quantity,
        onHandQty: onHand,
        availableQty: available,
        fromStockQty: Math.max(0, item.quantity - suggested),
      };
    });
  }

  private async withCurrentStock<T extends { itemId: string }>(
    planItems: T[],
    orderId: string,
  ) {
    const stockByItemId = await this.inventoryService.getStockLevels(
      planItems.map((planItem) => planItem.itemId),
      orderId,
    );

    return planItems.map((planItem) => {
      const { onHand, available } =
        stockByItemId.get(planItem.itemId) ?? NO_STOCK;
      return { ...planItem, onHandQty: onHand, availableQty: available };
    });
  }

  private async storeCurrentStock(
    tx: DbTransaction,
    productionOrderId: string,
    orderId: string,
  ): Promise<void> {
    const balance = balanceByItemSubquery(tx);
    const otherOrderDemand = openOrderDemandByItemSubquery(tx, orderId);

    await tx
      .update(productionOrderItems)
      .set({
        onHandQty: sql`coalesce(${balance.onHand}, 0)`,
        availableQty: sql`coalesce(${balance.onHand}, 0) - coalesce(${otherOrderDemand.demand}, 0)`,
      })
      .from(itemsTable)
      .leftJoin(balance, eq(balance.itemId, itemsTable.id))
      .leftJoin(otherOrderDemand, eq(otherOrderDemand.itemId, itemsTable.id))
      .where(
        and(
          eq(productionOrderItems.itemId, itemsTable.id),
          eq(productionOrderItems.productionOrderId, productionOrderId),
        ),
      );
  }

  private buildProductionOrderFilter(
    filters: ExportProductionOrdersReq,
  ): SQL | undefined {
    const keyword = filters.q ? containsPattern(filters.q) : undefined;
    return and(
      isNull(orders.deletedAt),
      keyword
        ? or(
            unaccentILike(orders.code, keyword),
            unaccentILike(productionOrders.code, keyword),
          )
        : undefined,
      filters.partnerId ? eq(orders.partnerId, filters.partnerId) : undefined,
      filters.startDate ? gte(orders.dueDate, filters.startDate) : undefined,
      filters.endDate ? lte(orders.dueDate, filters.endDate) : undefined,
      filters.status ? eq(productionOrders.status, filters.status) : undefined,
    );
  }

  private orderLsxCondition(orderId: string) {
    return and(
      eq(productionOrders.orderId, orderId),
      eq(productionOrders.sourceType, ProductionOrderSourceType.ORDER),
    );
  }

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
