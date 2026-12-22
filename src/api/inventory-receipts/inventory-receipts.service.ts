import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { addDays, format } from 'date-fns';
import {
  and,
  asc,
  count,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNull,
  lt,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import {
  getReceiptBillingStatuses,
  getReceiptLineBillings,
  receiptBillingStatusSubquery,
  type ReceiptBillingStatus,
} from '../payment-requests/payment-requests.billing.query.js';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import {
  getOffset,
  type PageOptions,
} from '../../common/schemas/page-options.schema.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import {
  buildXlsxBuffer,
  ensureExportWithinLimit,
  EXPORT_ROW_LIMIT,
  XLSX_MIME,
} from '../../common/utils/excel.js';
import { getFileTimestamp, vnToday, vnZone } from '../../common/utils/time.js';
import { formatDecimal, roundDecimal } from '../../common/utils/decimal.js';
import type { QualityQuantities } from '../../common/utils/quality-quantities.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  businessPartners,
  files,
  InventoryDocumentStatus,
  inventoryReceiptFiles,
  inventoryReceiptItems,
  type InventoryReceiptItemSelect,
  inventoryReceipts,
  type InventoryReceiptSelect,
  InventoryReceiptType,
  InventoryReferenceType,
  InventoryTransactionType,
  items,
  items as itemsTable,
  ItemType,
  productionJobs,
  ProductionJobLogAction,
  productionJobLogs,
  ProductionJobStatus,
  productionOrders,
  purchaseOrderItems,
  purchaseOrders,
  purchaseRequestItems,
  PurchaseOrderStatus,
  purchaseRequests,
  QualityInspectionOriginType,
  QualityInspectionStatus,
  QualityInspectionType,
  ReceiptStockKind,
  StockQualityStatus,
  SuppliedByParty,
  suppliers,
  units,
  users,
  inventoryReceiptCorrections,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  FormTemplateType,
  buildFormPdfFileName,
} from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import type { UpdateDocumentFilesReq } from '../files/schemas/update-document-files.req.schema.js';
import { FilesService } from '../files/files.service.js';
import {
  onHandQuantityByItemSubquery,
  itemStockColumns,
  jobIssueDemandSubquery,
} from '../inventory/item-stock.query.js';
import type { InventoryPostingLine } from '../inventory/inventory-posting.service.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { availableQuantityByItemSubquery } from '../inventory/available-quantity.query.js';
import { areReceiptIqcInspectionsCompleted } from '../iqc/iqc.query.js';
import { cancelReceiptInspections } from '../iqc/iqc.write.js';
import { IqcService } from '../iqc/iqc.service.js';
import {
  getJobFinalOperation,
  getJobQcCoverage,
  getReceivableOqcQuantitiesByJobId,
} from '../oqc/oqc.query.js';
import {
  getNcrTransferredQtyByJobId,
  getReceiptShortageQtyByJobId,
} from '../ncrs/ncrs.query.js';
import { createNcrFromReceiptShortage } from '../ncrs/ncrs.write.js';
import { completeProductionOrderIfJobsDone } from '../production-jobs/production-jobs.query.js';
import { getReceivedQuantityByPurchaseOrderItemId } from '../purchase-orders/purchase-orders.query.js';
import { getReturnedQuantityByReceiptItemId } from '../supplier-returns/supplier-returns.query.js';
import {
  getPurchaseOrderIdsByReceiptIds,
  getPurchaseSourcesByReceiptId,
  purchaseRequestSource,
  receiptIdsOfPurchaseOrder,
} from './inventory-receipts.query.js';
import type { CreateInventoryReceiptReq } from './schemas/create-inventory-receipt.req.schema.js';
import type { ExportInventoryReceiptsReq } from './schemas/export-inventory-receipts.req.schema.js';
import type { GetInventoryReceiptsReq } from './schemas/get-inventory-receipts.req.schema.js';
import type { InventoryReceiptItemReq } from './schemas/inventory-receipt-item.req.schema.js';
import {
  INVENTORY_RECEIPT_EXPORT_COLUMNS,
  InventoryReceiptExport,
} from './inventory-receipts.export.js';
import type { PostFinishedGoodsReceiptLineReq } from './schemas/post-finished-goods-receipt.req.schema.js';
import type { UpdateInventoryReceiptReq } from './schemas/update-inventory-receipt.req.schema.js';
import {
  getCorrectionRangeByReceiptItemId,
  getPaymentLockedReceiptItemIds,
} from './inventory-receipt-corrections.query.js';
import {
  CONFIRMED_RECEIPT_STATUSES,
  generateReceiptCode,
} from './inventory-receipts.write.js';
import { z } from 'zod';
import {
  inventoryReceiptResSchema,
  type InventoryReceiptRes,
} from './schemas/inventory-receipt.res.schema.js';
import {
  pageInventoryReceiptItemResSchema,
  type PageInventoryReceiptItemRes,
} from './schemas/page-inventory-receipt-item.res.schema.js';
import {
  pageInventoryReceiptResSchema,
  type PageInventoryReceiptRes,
} from './schemas/page-inventory-receipt.res.schema.js';

/** Loại phiếu → loại bút toán lúc `post` — bảng đầy đủ ở `docs/CODEMAPS/inventory.md`. */
const receiptTypeTransactionType: Record<
  InventoryReceiptType,
  InventoryTransactionType
> = {
  [InventoryReceiptType.PURCHASE]: InventoryTransactionType.RECEIPT,
  [InventoryReceiptType.RETURN]: InventoryTransactionType.RECEIPT,
  [InventoryReceiptType.PRODUCTION]: InventoryTransactionType.PRODUCTION_IN,
  [InventoryReceiptType.OTHER]: InventoryTransactionType.RECEIPT,
};

/** Loại phiếu có `reason` ("PO / Lý do" do Kho ghi tay), xem `effectiveReason` và
 * `resolvePoOrReason`. */
const RECEIPT_TYPES_WITH_REASON: ReadonlySet<InventoryReceiptType> = new Set([
  InventoryReceiptType.OTHER,
  InventoryReceiptType.RETURN,
]);

/** Số ngày được lùi ngày chứng từ của phiếu nhập so với hôm nay (giờ VN). */
const MAX_RECEIPT_BACKDATE_DAYS = 7;

type ReceiptParty = {
  name: string;
  address: string | null;
  taxCode: string | null;
};

/** Khối "đơn vị giao" trên phiếu in: NCC với phiếu mua, khách hàng với phiếu trả hàng. */
function resolveReceiptParty(receipt: {
  supplier: ReceiptParty | null;
  partner: ReceiptParty | null;
}) {
  const [title, label, partner] = receipt.supplier
    ? ['Thông tin nhà cung cấp', 'Tên nhà cung cấp', receipt.supplier]
    : ['Thông tin khách hàng', 'Tên khách hàng', receipt.partner];

  return {
    partner_title: title,
    partner_label: label,
    partner_name: partner?.name ?? '',
    partner_address: partner?.address ?? '',
    partner_tax_code: partner?.taxCode ?? '',
  };
}

type IqcSourceIds = {
  supplierId: string | null;
  partnerId: string | null;
};

@Injectable()
export class InventoryReceiptsService {
  private static readonly CONFIRMED_STATUSES = CONFIRMED_RECEIPT_STATUSES;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly filesService: FilesService,
    private readonly inventoryPostingService: InventoryPostingService,
    private readonly iqcService: IqcService,
    private readonly pdfRendererService: PdfRendererService,
  ) {}

  async getInventoryReceipts(
    query: GetInventoryReceiptsReq,
    stockKind: ReceiptStockKind,
  ): Promise<OffsetPaginatedDto<PageInventoryReceiptRes>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const filtersOf = (table: typeof inventoryReceipts) =>
      and(
        eq(table.stockKind, stockKind),
        // Tìm theo mã phiếu hoặc mã/tên vật tư trong các dòng của phiếu. `inArray` + subquery độc lập
        // (không tương quan) vì relational query đặt alias cho bảng chính, `exists` tương quan sẽ vỡ.
        keyword
          ? or(
              unaccentILike(table.code, keyword),
              inArray(
                table.id,
                this.db
                  .select({ receiptId: inventoryReceiptItems.receiptId })
                  .from(inventoryReceiptItems)
                  .innerJoin(
                    itemsTable,
                    eq(itemsTable.id, inventoryReceiptItems.itemId),
                  )
                  .where(
                    or(
                      unaccentILike(itemsTable.code, keyword),
                      unaccentILike(itemsTable.name, keyword),
                    ),
                  ),
              ),
            )
          : undefined,
        query.receiptType
          ? eq(table.receiptType, query.receiptType)
          : undefined,
        query.status ? eq(table.status, query.status) : undefined,
        query.billingStatus
          ? this.hasBillingStatus(table.id, query.billingStatus)
          : undefined,
        query.supplierId ? eq(table.supplierId, query.supplierId) : undefined,
        query.partnerId ? eq(table.partnerId, query.partnerId) : undefined,
        query.productionOrderId
          ? eq(table.productionOrderId, query.productionOrderId)
          : undefined,
        query.productionJobId
          ? eq(table.productionJobId, query.productionJobId)
          : undefined,
        query.purchaseOrderId
          ? inArray(
              table.id,
              receiptIdsOfPurchaseOrder(this.db, query.purchaseOrderId),
            )
          : undefined,
        query.startDate ? gte(table.receiptDate, query.startDate) : undefined,
        // Exclusive next-day boundary — `endDate` parses to midnight UTC, `lte` would drop same-day rows.
        query.endDate
          ? lt(
              table.receiptDate,
              new Date(query.endDate.getTime() + 24 * 60 * 60 * 1000),
            )
          : undefined,
      );

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.inventoryReceipts.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: query.limit,
        offset: getOffset(query),
        orderBy: { receiptDate: 'desc', createdAt: 'desc' },
        with: {
          supplier: true,
          partner: true,
          purchaseRequest: {
            with: {
              productionOrder: { with: { order: true } },
            },
          },
          productionOrder: { with: { order: true } },
          productionJob: true,
          posterBy: true,
          creatorBy: true,
          items: { with: { item: { with: { imageFile: true } }, unit: true } },
        },
      }),
      this.db
        .select({ total: count() })
        .from(inventoryReceipts)
        .where(filtersOf(inventoryReceipts)),
    ]);

    const receiptIds = entities.map((entity) => entity.id);
    const [
      purchaseSources,
      purchaseOrdersByReceiptId,
      billingStatusByReceiptId,
    ] = await Promise.all([
      getPurchaseSourcesByReceiptId(this.db, receiptIds),
      this.getPurchaseOrdersByReceiptId(receiptIds),
      getReceiptBillingStatuses(this.db, receiptIds),
    ]);

    return new OffsetPaginatedDto(
      z.array(pageInventoryReceiptResSchema).parse(
        entities.map((entity) => {
          const receiptPurchaseOrders =
            purchaseOrdersByReceiptId.get(entity.id) ?? [];
          return {
            ...entity,
            purchaseOrders: receiptPurchaseOrders,
            billingStatus: billingStatusByReceiptId.get(entity.id) ?? null,
            poOrReason: this.resolvePoOrReason(
              entity,
              purchaseSources.get(entity.id),
            ),
          };
        }),
      ),
      new OffsetPaginationDto(total, query),
    );
  }

  /** `stockKind` do route gọi truyền vào nên phiếu thành phẩm không lọt vào file của vật tư. */
  async exportInventoryReceipts(
    query: ExportInventoryReceiptsReq,
    stockKind: ReceiptStockKind,
  ): Promise<StreamableFile> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const filtersOf = (table: typeof inventoryReceipts) =>
      and(
        eq(table.stockKind, stockKind),
        keyword
          ? or(
              unaccentILike(table.code, keyword),
              inArray(
                table.id,
                this.db
                  .select({ receiptId: inventoryReceiptItems.receiptId })
                  .from(inventoryReceiptItems)
                  .innerJoin(
                    itemsTable,
                    eq(itemsTable.id, inventoryReceiptItems.itemId),
                  )
                  .where(
                    or(
                      unaccentILike(itemsTable.code, keyword),
                      unaccentILike(itemsTable.name, keyword),
                    ),
                  ),
              ),
            )
          : undefined,
        query.receiptType
          ? eq(table.receiptType, query.receiptType)
          : undefined,
        query.status ? eq(table.status, query.status) : undefined,
        query.billingStatus
          ? this.hasBillingStatus(table.id, query.billingStatus)
          : undefined,
        query.supplierId ? eq(table.supplierId, query.supplierId) : undefined,
        query.partnerId ? eq(table.partnerId, query.partnerId) : undefined,
        query.productionOrderId
          ? eq(table.productionOrderId, query.productionOrderId)
          : undefined,
        query.productionJobId
          ? eq(table.productionJobId, query.productionJobId)
          : undefined,
        query.purchaseOrderId
          ? inArray(
              table.id,
              receiptIdsOfPurchaseOrder(this.db, query.purchaseOrderId),
            )
          : undefined,
        query.startDate ? gte(table.receiptDate, query.startDate) : undefined,
        query.endDate
          ? lt(
              table.receiptDate,
              new Date(query.endDate.getTime() + 24 * 60 * 60 * 1000),
            )
          : undefined,
      );

    const receipts = await this.db.query.inventoryReceipts.findMany({
      where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
      limit: EXPORT_ROW_LIMIT + 1,
      orderBy: { receiptDate: 'desc', createdAt: 'desc' },
      with: {
        supplier: true,
        purchaseRequest: {
          with: { productionOrder: { with: { order: true } } },
        },
        productionOrder: { with: { order: true } },
      },
    });
    ensureExportWithinLimit(receipts.length);

    const receiptIds = receipts.map((receipt) => receipt.id);
    const [purchaseSourcesByReceiptId, purchaseOrdersByReceiptId] =
      await Promise.all([
        getPurchaseSourcesByReceiptId(this.db, receiptIds),
        this.getPurchaseOrdersByReceiptId(receiptIds),
      ]);

    const receiptExports: InventoryReceiptExport[] = receipts.map(
      (receipt) => ({
        code: receipt.code,
        purchaseOrderCodes: (
          purchaseOrdersByReceiptId.get(receipt.id) ?? []
        ).map((purchaseOrder) => purchaseOrder.code),
        poOrReason: this.resolvePoOrReason(
          receipt,
          purchaseSourcesByReceiptId.get(receipt.id),
        ),
        receiptDate: receipt.receiptDate,
        receiptType: receipt.receiptType,
        supplierName: receipt.supplier?.name ?? null,
        status: receipt.status,
      }),
    );
    const buffer = await buildXlsxBuffer(
      'Phiếu nhập kho',
      INVENTORY_RECEIPT_EXPORT_COLUMNS,
      receiptExports,
    );

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="inventory-receipts-${getFileTimestamp()}.xlsx"`,
    });
  }

  private hasBillingStatus(
    receiptId: AnyPgColumn,
    billingStatus: ReceiptBillingStatus,
  ) {
    const statuses = receiptBillingStatusSubquery(this.db);
    return inArray(
      receiptId,
      this.db
        .select({ receiptId: statuses.receiptId })
        .from(statuses)
        .where(eq(statuses.billingStatus, billingStatus)),
    );
  }

  /** PO (id, mã) của từng phiếu, suy từ các dòng phiếu và sắp theo id PO để thứ tự ổn định. */
  private async getPurchaseOrdersByReceiptId(
    receiptIds: string[],
  ): Promise<Map<string, { id: string; code: string }[]>> {
    const purchaseOrderIdsByReceiptId = await getPurchaseOrderIdsByReceiptIds(
      this.db,
      receiptIds,
    );
    const purchaseOrderIds = [
      ...new Set([...purchaseOrderIdsByReceiptId.values()].flat()),
    ];
    if (!purchaseOrderIds.length) {
      return new Map();
    }

    const receiptPurchaseOrders = await this.db
      .select({ id: purchaseOrders.id, code: purchaseOrders.code })
      .from(purchaseOrders)
      .where(inArray(purchaseOrders.id, purchaseOrderIds));
    const purchaseOrderById = new Map(
      receiptPurchaseOrders.map((purchaseOrder) => [
        purchaseOrder.id,
        purchaseOrder,
      ]),
    );

    return new Map(
      [...purchaseOrderIdsByReceiptId].map(([receiptId, orderIds]) => [
        receiptId,
        orderIds.flatMap((orderId) => purchaseOrderById.get(orderId) ?? []),
      ]),
    );
  }

  /** Cột "PO / Lý do" của danh sách phiếu nhập ("hàng này nhập về cho cái gì"). Thứ tự ưu tiên:
   * `reason` do Kho ghi (`OTHER`/`RETURN`) -> nguồn từ các đề xuất mua hàng của những dòng đã nhập
   * (nhiều nguồn nối bằng ", ") -> đề xuất gắn trên phiếu -> PO của đơn hàng qua LSX. */
  private resolvePoOrReason(
    receipt: {
      receiptType: InventoryReceiptType;
      reason: string | null;
      purchaseRequest: Parameters<typeof purchaseRequestSource>[0] | null;
      productionOrder: {
        order: { buyerPoNo: string | null } | null;
      } | null;
    },
    purchaseSources: string[] | undefined,
  ): string | null {
    if (RECEIPT_TYPES_WITH_REASON.has(receipt.receiptType)) {
      return receipt.reason;
    }
    if (purchaseSources?.length) {
      return purchaseSources.join(', ');
    }

    return receipt.purchaseRequest
      ? purchaseRequestSource(receipt.purchaseRequest)
      : (receipt.productionOrder?.order?.buyerPoNo ?? null);
  }

  /** Ba ô ký lấy từ dữ liệu thật: Người lập = người tạo phiếu, QC = người kiểm của phiếu IQC đầu
   * tiên chưa huỷ, Xác nhận nhập kho = người ghi sổ (`post`). "PO / Lý do" dùng chung quy tắc với
   * cột của danh sách (`resolvePoOrReason`). Phiếu không có NCC/khách (nhập thành phẩm) thì ẩn khối
   * đơn vị giao. */
  async exportInventoryReceiptPdf(
    receiptId: string,
    stockKind: ReceiptStockKind,
  ): Promise<StreamableFile> {
    const [
      receipt,
      receiptLines,
      purchaseSourcesByReceiptId,
      receiptInspection,
    ] = await Promise.all([
      this.db.query.inventoryReceipts.findFirst({
        where: { id: receiptId, stockKind },
        with: {
          supplier: true,
          partner: true,
          purchaseRequest: {
            with: { productionOrder: { with: { order: true } } },
          },
          productionOrder: { with: { order: true } },
          creatorBy: true,
          posterBy: true,
        },
      }),
      this.db
        .select({
          item: getTableColumns(itemsTable),
          unit: getTableColumns(units),
          quantity: inventoryReceiptItems.quantity,
          qualityStatus: inventoryReceiptItems.qualityStatus,
          quotationQuantity: inventoryReceiptItems.quotationQuantity,
          quotationUnit: purchaseOrderItems.quotationUnit,
          purchaseOrderCode: purchaseOrders.code,
          note: inventoryReceiptItems.note,
        })
        .from(inventoryReceiptItems)
        .innerJoin(itemsTable, eq(itemsTable.id, inventoryReceiptItems.itemId))
        .leftJoin(units, eq(units.id, inventoryReceiptItems.unitId))
        .leftJoin(
          purchaseOrderItems,
          eq(purchaseOrderItems.id, inventoryReceiptItems.purchaseOrderItemId),
        )
        .leftJoin(
          purchaseOrders,
          eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId),
        )
        .where(eq(inventoryReceiptItems.receiptId, receiptId))
        .orderBy(asc(inventoryReceiptItems.createdAt)),
      getPurchaseSourcesByReceiptId(this.db, [receiptId]),
      this.db.query.qualityInspections.findFirst({
        where: {
          inspectionType: QualityInspectionType.IQC,
          originType: QualityInspectionOriginType.INVENTORY_RECEIPT,
          originId: receiptId,
          status: { ne: QualityInspectionStatus.CANCELLED },
          inspectedBy: { isNotNull: true },
        },
        orderBy: { requestedAt: 'asc' },
        with: { inspectorBy: true },
      }),
    ]);

    if (!receipt) {
      throw new AppException(ErrorCode.E096, HttpStatus.NOT_FOUND);
    }

    // Một phiếu có thể gom dòng của nhiều đơn mua.
    const purchaseOrderCodes = [
      ...new Set(
        receiptLines
          .map((line) => line.purchaseOrderCode)
          .filter((orderCode) => orderCode !== null),
      ),
    ];

    const context = {
      code: receipt.code,
      receipt_date: format(receipt.receiptDate, 'dd/MM/yyyy', { in: vnZone }),
      purchase_order_codes: purchaseOrderCodes.join(', '),
      source:
        this.resolvePoOrReason(
          receipt,
          purchaseSourcesByReceiptId.get(receiptId),
        ) ?? '',
      ...resolveReceiptParty(receipt),
      creator_name: receipt.creatorBy?.fullName ?? '',
      creator_date: format(receipt.createdAt, 'dd/MM/yyyy', { in: vnZone }),
      qc_name: receiptInspection?.inspectorBy?.fullName ?? '',
      qc_date: receiptInspection?.startedAt
        ? format(receiptInspection.startedAt, 'dd/MM/yyyy', { in: vnZone })
        : '',
      poster_name: receipt.posterBy?.fullName ?? '',
      poster_date: receipt.postedAt
        ? format(receipt.postedAt, 'dd/MM/yyyy', { in: vnZone })
        : '',
      receipt_items: receiptLines.map((line, index) => ({
        stt: index + 1,
        item_code: line.item.code,
        item_name: line.item.name,
        unit_name: line.unit?.name ?? '',
        quantity: formatDecimal(line.quantity),
        converted_quantity:
          line.quotationQuantity !== null
            ? `${formatDecimal(line.quotationQuantity)} ${line.quotationUnit ?? ''}`.trim()
            : '-',
        note: line.note ?? '',
      })),
    };

    const buffer = await this.pdfRendererService.render(
      FormTemplateType.STOCK_IN_SLIP,
      context,
    );

    const fileName = buildFormPdfFileName(
      FormTemplateType.STOCK_IN_SLIP,
      receipt.code,
    );
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  async getInventoryReceipt(
    receiptId: string,
    stockKind: ReceiptStockKind,
  ): Promise<InventoryReceiptRes> {
    const inventoryReceipt = await this.db.query.inventoryReceipts.findFirst({
      where: { id: receiptId, stockKind },
      with: {
        supplier: true,
        partner: true,
        purchaseRequest: true,
        productionOrder: true,
        productionJob: true,
        confirmerBy: true,
        posterBy: true,
        creatorBy: true,
        files: {
          with: { file: true },
          orderBy: { createdAt: 'asc', id: 'asc' },
        },
      },
    });

    if (!inventoryReceipt) {
      throw new AppException(ErrorCode.E096, HttpStatus.NOT_FOUND);
    }

    const purchaseRequest = inventoryReceipt.purchaseRequestId
      ? await this.db.query.purchaseRequests.findFirst({
          where: { id: inventoryReceipt.purchaseRequestId },
          columns: { productionJobId: true },
        })
      : undefined;

    const [lines, purchaseOrdersByReceiptId] = await Promise.all([
      this.getReceiptLines(receiptId, {
        productionJobId: purchaseRequest?.productionJobId,
        productionOrderId: inventoryReceipt.productionOrderId,
        isCorrectable:
          inventoryReceipt.stockKind === ReceiptStockKind.MATERIAL &&
          inventoryReceipt.receiptType === InventoryReceiptType.PURCHASE &&
          inventoryReceipt.status === InventoryDocumentStatus.POSTED,
      }),
      this.getPurchaseOrdersByReceiptId([receiptId]),
    ]);
    const receiptPurchaseOrders =
      purchaseOrdersByReceiptId.get(receiptId) ?? [];

    return inventoryReceiptResSchema.parse({
      ...inventoryReceipt,
      purchaseOrders: receiptPurchaseOrders,
      items: lines,
      files: inventoryReceipt.files.map((receiptFile) => receiptFile.file),
    });
  }

  /** Dòng của một phiếu thành phẩm, phân trang theo mã thành phẩm (cùng thứ tự `getInventoryReceipt`).
   * `q` khớp mã hoặc tên thành phẩm. Dialog xác nhận nhập kho dùng route này để không phải nạp cả phiếu. */
  async getFinishedGoodsReceiptItems(
    receiptId: string,
    query: PageOptions,
  ): Promise<OffsetPaginatedDto<PageInventoryReceiptItemRes>> {
    const [inventoryReceipt] = await this.db
      .select({ id: inventoryReceipts.id })
      .from(inventoryReceipts)
      .where(
        and(
          eq(inventoryReceipts.id, receiptId),
          eq(inventoryReceipts.stockKind, ReceiptStockKind.FINISHED_GOODS),
        ),
      )
      .limit(1);
    if (!inventoryReceipt) {
      throw new AppException(ErrorCode.E096, HttpStatus.NOT_FOUND);
    }

    const keyword = query.q ? containsPattern(query.q) : undefined;
    const where = and(
      eq(inventoryReceiptItems.receiptId, receiptId),
      keyword
        ? or(
            unaccentILike(itemsTable.code, keyword),
            unaccentILike(itemsTable.name, keyword),
          )
        : undefined,
    );

    const [receiptItems, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: inventoryReceiptItems.id,
          quantity: inventoryReceiptItems.quantity,
          qualityStatus: inventoryReceiptItems.qualityStatus,
          unitPrice: inventoryReceiptItems.unitPrice,
          note: inventoryReceiptItems.note,
          item: getTableColumns(itemsTable),
          imageFile: getTableColumns(files),
          unit: getTableColumns(units),
        })
        .from(inventoryReceiptItems)
        .innerJoin(itemsTable, eq(itemsTable.id, inventoryReceiptItems.itemId))
        .leftJoin(files, eq(files.id, itemsTable.imageFileId))
        .innerJoin(units, eq(units.id, inventoryReceiptItems.unitId))
        .where(where)
        .orderBy(asc(itemsTable.code), asc(inventoryReceiptItems.id))
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db
        .select({ total: count() })
        .from(inventoryReceiptItems)
        .innerJoin(itemsTable, eq(itemsTable.id, inventoryReceiptItems.itemId))
        .where(where),
    ]);

    return new OffsetPaginatedDto(
      z.array(pageInventoryReceiptItemResSchema).parse(
        receiptItems.map(({ imageFile, ...receiptItem }) => ({
          ...receiptItem,
          item: { ...receiptItem.item, imageFile },
        })),
      ),
      new OffsetPaginationDto(total, query),
    );
  }

  /** `.select()` + join thay vì `with: { items }` vì `onHand`/`bomDemand`/`fromStock`/`available`
   * không phải cột thật. Ba cột đầu ở `item-stock.query.ts` (dùng chung với
   * `PurchaseRequestsService`); `available` từ `availableQuantityByItemSubquery`. */
  private async getReceiptLines(
    receiptId: string,
    scope: {
      productionJobId?: string | null;
      productionOrderId?: string | null;
      isCorrectable?: boolean;
    },
  ) {
    const balance = onHandQuantityByItemSubquery(this.db);
    const demand = jobIssueDemandSubquery(this.db, scope);
    // "Khả dụng" cùng nguồn màn Tồn kho vật tư, không phải `onHand − bomDemand` của riêng Job này.
    const available = availableQuantityByItemSubquery(this.db);

    const [rows, returnedByReceiptItemId, billingLines, corrections] =
      await Promise.all([
        this.db
          .select({
            id: inventoryReceiptItems.id,
            quantity: inventoryReceiptItems.quantity,
            qualityStatus: inventoryReceiptItems.qualityStatus,
            unitPrice: inventoryReceiptItems.unitPrice,
            quotationQuantity: inventoryReceiptItems.quotationQuantity,
            note: inventoryReceiptItems.note,
            item: getTableColumns(items),
            imageFile: getTableColumns(files),
            unit: getTableColumns(units),
            purchaseOrderItem: getTableColumns(purchaseOrderItems),
            purchaseOrder: getTableColumns(purchaseOrders),
            quotationUnit: purchaseOrderItems.quotationUnit,
            ...itemStockColumns(balance, demand),
            available: available.availableQuantity,
          })
          .from(inventoryReceiptItems)
          .innerJoin(items, eq(items.id, inventoryReceiptItems.itemId))
          .leftJoin(files, eq(files.id, items.imageFileId))
          .innerJoin(units, eq(units.id, inventoryReceiptItems.unitId))
          .leftJoin(
            purchaseOrderItems,
            eq(
              purchaseOrderItems.id,
              inventoryReceiptItems.purchaseOrderItemId,
            ),
          )
          .leftJoin(
            purchaseOrders,
            eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId),
          )
          .leftJoin(balance, eq(balance.itemId, items.id))
          .leftJoin(demand, eq(demand.itemId, items.id))
          .innerJoin(available, eq(available.itemId, items.id))
          .where(eq(inventoryReceiptItems.receiptId, receiptId))
          .orderBy(asc(items.code)),
        getReturnedQuantityByReceiptItemId(this.db, receiptId),
        getReceiptLineBillings(this.db, { receiptIds: [receiptId] }),
        this.db
          .select({
            id: inventoryReceiptCorrections.id,
            receiptItemId: inventoryReceiptCorrections.inventoryReceiptItemId,
            quantityDelta: inventoryReceiptCorrections.quantityDelta,
            quotationQuantityDelta:
              inventoryReceiptCorrections.quotationQuantityDelta,
            reason: inventoryReceiptCorrections.reason,
            createdAt: inventoryReceiptCorrections.createdAt,
            createdByName: users.fullName,
          })
          .from(inventoryReceiptCorrections)
          .innerJoin(
            inventoryReceiptItems,
            eq(
              inventoryReceiptItems.id,
              inventoryReceiptCorrections.inventoryReceiptItemId,
            ),
          )
          .leftJoin(users, eq(users.id, inventoryReceiptCorrections.createdBy))
          .where(eq(inventoryReceiptItems.receiptId, receiptId))
          .orderBy(asc(inventoryReceiptCorrections.createdAt)),
      ]);
    const unbilledByReceiptItemId = new Map(
      billingLines.map((line) => [
        line.inventoryReceiptItemId,
        line.unbilledQuantity,
      ]),
    );

    const correctionRangeByReceiptItemId =
      await getCorrectionRangeByReceiptItemId(
        this.db,
        rows.flatMap((row) => {
          if (!scope.isCorrectable || !row.purchaseOrderItem) return [];
          return [
            {
              receiptItemId: row.id,
              quantity: row.quantity,
              purchaseOrderItemId: row.purchaseOrderItem.id,
              orderedQuantity:
                row.purchaseOrderItem.originalQuantity ??
                row.purchaseOrderItem.quantity,
            },
          ];
        }),
      );

    const paymentLockedReceiptItemIds = await getPaymentLockedReceiptItemIds(
      this.db,
      scope.isCorrectable ? rows.map((row) => row.id) : [],
    );

    return rows.map(({ imageFile, ...row }) => {
      const returnedQuantity = returnedByReceiptItemId.get(row.id) ?? 0;
      const actualQuantity = Math.max(row.quantity - returnedQuantity, 0);
      return {
        ...row,
        item: { ...row.item, imageFile },
        orderedQuotationQuantity:
          row.purchaseOrderItem?.quotationQuantity ?? null,
        currency: row.purchaseOrder?.currency ?? null,
        returnedQuantity,
        actualQuantity,
        unbilledQuantity: unbilledByReceiptItemId.get(row.id) ?? null,
        correctionRange: correctionRangeByReceiptItemId.get(row.id),
        isPaymentLocked: paymentLockedReceiptItemIds.has(row.id),
        corrections: corrections.filter(
          (correction) => correction.receiptItemId === row.id,
        ),
      };
    });
  }

  async createInventoryReceipt(
    body: CreateInventoryReceiptReq,
    userId: string,
    stockKind: ReceiptStockKind,
  ): Promise<InventoryReceiptRes> {
    const baseUnitByItemId = await this.ensureItemsValid(
      body.items,
      body.receiptType,
      stockKind,
    );
    await this.ensureReferencesValid(body);
    this.ensureSupplierPartnerExclusive(body);
    this.ensureProductionJobRequired(body.receiptType, body.productionJobId);
    const quotationUnitPurchaseOrderItemIds =
      await this.ensurePurchaseOrderItemsValid(body.items, body.supplierId);
    this.ensureOtherReceiptShape(body, body.items);
    this.ensureReceiptDateAllowed(body.receiptDate);

    const { items: itemsToCreate, ...receiptFields } = body;
    await this.ensureReceiptQuantitiesWithinOrdered(this.db, itemsToCreate);

    const receiptId = await this.db.transaction(async (tx) => {
      const code = await generateReceiptCode(tx, body.receiptDate);

      const [inventoryReceipt] = await tx
        .insert(inventoryReceipts)
        .values({
          ...receiptFields,
          reason: this.effectiveReason(body.receiptType, body.reason),
          suppliedBy:
            body.receiptType === InventoryReceiptType.RETURN
              ? SuppliedByParty.PARTNER
              : SuppliedByParty.PURCHASED,
          stockKind,
          code,
          createdBy: userId,
        })
        .returning();

      await tx.insert(inventoryReceiptItems).values(
        itemsToCreate.map((item) => ({
          ...item,
          receiptId: inventoryReceipt.id,
          unitId: item.unitId ?? baseUnitByItemId.get(item.itemId)!,
          quotationQuantity:
            item.purchaseOrderItemId &&
            quotationUnitPurchaseOrderItemIds.has(item.purchaseOrderItemId)
              ? item.quotationQuantity
              : undefined,
        })),
      );

      return inventoryReceipt.id;
    });

    return this.getInventoryReceipt(receiptId, stockKind);
  }

  async updateInventoryReceipt(
    receiptId: string,
    body: UpdateInventoryReceiptReq,
    stockKind: ReceiptStockKind,
  ): Promise<InventoryReceiptRes> {
    const inventoryReceipt = await this.ensureReceiptDraft(
      receiptId,
      stockKind,
    );

    const baseUnitByItemId = await this.ensureItemsValid(
      body.items,
      body.receiptType ?? inventoryReceipt.receiptType,
      stockKind,
    );
    await this.ensureReferencesValid(body);
    this.ensureSupplierPartnerExclusive({
      supplierId: body.supplierId ?? inventoryReceipt.supplierId,
      partnerId: body.partnerId ?? inventoryReceipt.partnerId,
    });
    this.ensureProductionJobRequired(
      body.receiptType ?? inventoryReceipt.receiptType,
      body.productionJobId ?? inventoryReceipt.productionJobId,
    );
    const quotationUnitPurchaseOrderItemIds =
      await this.ensurePurchaseOrderItemsValid(
        body.items,
        body.supplierId ?? inventoryReceipt.supplierId,
      );

    const effective = {
      receiptType: body.receiptType ?? inventoryReceipt.receiptType,
      reason: body.reason !== undefined ? body.reason : inventoryReceipt.reason,
      supplierId: body.supplierId ?? inventoryReceipt.supplierId,
      partnerId: body.partnerId ?? inventoryReceipt.partnerId,
      productionJobId: body.productionJobId ?? inventoryReceipt.productionJobId,
    };
    this.ensureOtherReceiptShape(effective, body.items);
    if (
      body.receiptDate &&
      body.receiptDate.getTime() !== inventoryReceipt.receiptDate.getTime()
    ) {
      this.ensureReceiptDateAllowed(body.receiptDate);
    }

    const { items: itemsToReplace, ...receiptFields } = body;
    await this.ensureReceiptQuantitiesWithinOrdered(this.db, itemsToReplace);

    await this.db.transaction(async (tx) => {
      await tx
        .update(inventoryReceipts)
        .set({
          ...receiptFields,
          reason: this.effectiveReason(effective.receiptType, effective.reason),
          suppliedBy:
            effective.receiptType === InventoryReceiptType.RETURN
              ? SuppliedByParty.PARTNER
              : SuppliedByParty.PURCHASED,
        })
        .where(eq(inventoryReceipts.id, receiptId));

      await tx
        .delete(inventoryReceiptItems)
        .where(eq(inventoryReceiptItems.receiptId, receiptId));

      await tx.insert(inventoryReceiptItems).values(
        itemsToReplace.map((item) => ({
          ...item,
          receiptId,
          unitId: item.unitId ?? baseUnitByItemId.get(item.itemId)!,
          quotationQuantity:
            item.purchaseOrderItemId &&
            quotationUnitPurchaseOrderItemIds.has(item.purchaseOrderItemId)
              ? item.quotationQuantity
              : undefined,
        })),
      );
    });

    return this.getInventoryReceipt(receiptId, stockKind);
  }

  /**
   * Thay danh sách file đính kèm của phiếu nhập kho.
   *
   * Rules:
   * - Chỉ xoá file bị bỏ và thêm file mới, không xoá hết rồi ghi lại, để file cũ giữ `createdAt` và
   *   danh sách không đổi thứ tự.
   * - Phiếu `POSTED` vẫn đính kèm được vì file không ảnh hưởng tồn kho.
   */
  async updateInventoryReceiptFiles(
    receiptId: string,
    body: UpdateDocumentFilesReq,
    stockKind: ReceiptStockKind,
  ): Promise<void> {
    const fileIds = [...new Set(body.fileIds)];
    await this.filesService.linkFiles(fileIds);

    await this.db.transaction(async (tx) => {
      const inventoryReceipt = await this.getInventoryReceiptForUpdate(
        tx,
        receiptId,
        stockKind,
      );

      if (inventoryReceipt.status === InventoryDocumentStatus.CANCELLED) {
        throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
      }

      await tx
        .delete(inventoryReceiptFiles)
        .where(
          and(
            eq(inventoryReceiptFiles.receiptId, receiptId),
            notInArray(inventoryReceiptFiles.fileId, fileIds),
          ),
        );

      if (fileIds.length > 0) {
        await tx
          .insert(inventoryReceiptFiles)
          .values(fileIds.map((fileId) => ({ receiptId, fileId })))
          .onConflictDoNothing();
      }
    });
  }

  async deleteInventoryReceipt(
    receiptId: string,
    stockKind: ReceiptStockKind,
  ): Promise<void> {
    await this.ensureReceiptDraft(receiptId, stockKind);

    await this.db
      .delete(inventoryReceipts)
      .where(eq(inventoryReceipts.id, receiptId));
  }

  /** `DRAFT -> PENDING_RECEIPT`/`PENDING_IQC`, chưa đụng tồn kho. `requiresIqc` sinh một phiếu IQC
   * (`NOT_INSPECTED`) cho mỗi dòng, cùng transaction. See `docs/CODEMAPS/inventory.md`. */
  async confirmInventoryReceipt(
    receiptId: string,
    userId: string,
    stockKind: ReceiptStockKind,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const inventoryReceipt = await this.getInventoryReceiptForUpdate(
        tx,
        receiptId,
        stockKind,
      );

      if (inventoryReceipt.status !== InventoryDocumentStatus.DRAFT) {
        throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
      }

      const itemsToConfirm = await tx.query.inventoryReceiptItems.findMany({
        where: { receiptId },
      });

      if (!itemsToConfirm.length) {
        throw new AppException(ErrorCode.E151, HttpStatus.BAD_REQUEST);
      }

      // PO có thể bị huỷ sau khi phiếu nháp được tạo: `create`/`update` đã kiểm, `confirm`/`post`
      // phải kiểm lại.
      const purchaseOrderIdsByReceiptId = await getPurchaseOrderIdsByReceiptIds(
        tx,
        [receiptId],
      );
      await this.ensurePurchaseOrdersOrdered(
        purchaseOrderIdsByReceiptId.get(receiptId) ?? [],
        tx,
      );

      await this.ensureReceiptQuantitiesWithinOrdered(tx, itemsToConfirm);

      if (inventoryReceipt.receiptType === InventoryReceiptType.PRODUCTION) {
        await this.ensureProductionReceiptOqcCleared(
          tx,
          inventoryReceipt,
          itemsToConfirm,
        );
      }

      let status = InventoryDocumentStatus.PENDING_RECEIPT;

      if (inventoryReceipt.requiresIqc) {
        const receiptPurchaseOrderIds =
          purchaseOrderIdsByReceiptId.get(receiptId) ?? [];
        const { supplierId, partnerId } = await this.resolveIqcSourceIds(
          tx,
          inventoryReceipt,
          receiptPurchaseOrderIds,
        );

        const receiptLinePurchaseOrders = await tx
          .select({
            receiptItemId: inventoryReceiptItems.id,
            purchaseOrderId: purchaseOrderItems.purchaseOrderId,
          })
          .from(inventoryReceiptItems)
          .innerJoin(
            purchaseOrderItems,
            eq(
              purchaseOrderItems.id,
              inventoryReceiptItems.purchaseOrderItemId,
            ),
          )
          .where(eq(inventoryReceiptItems.receiptId, receiptId));
        const purchaseOrderIdByReceiptItemId = new Map(
          receiptLinePurchaseOrders.map((receiptLine) => [
            receiptLine.receiptItemId,
            receiptLine.purchaseOrderId,
          ]),
        );

        await this.iqcService.createInspectionsFromReceipt(tx, {
          inventoryReceiptId: receiptId,
          supplierId,
          partnerId,
          reason: inventoryReceipt.reason,
          inspectionDate: new Date(),
          lines: itemsToConfirm.map((item) => ({
            inventoryReceiptItemId: item.id,
            purchaseOrderId:
              purchaseOrderIdByReceiptItemId.get(item.id) ?? null,
            itemId: item.itemId,
            quantity: item.quantity,
            note: item.note,
          })),
          userId,
        });

        status = InventoryDocumentStatus.PENDING_IQC;
      }

      await tx
        .update(inventoryReceipts)
        .set({ status, confirmedBy: userId, confirmedAt: new Date() })
        .where(eq(inventoryReceipts.id, receiptId));
    });
  }

  /** `PENDING_RECEIPT`/`PENDING_IQC`/`IQC_COMPLETED -> POSTED` — ghi sổ qua
   * `InventoryPostingService`, sau đó phiếu bất biến.
   *
   * Rules:
   * - `PENDING_IQC`/`IQC_COMPLETED` bị chặn (`E153`) nếu còn phiếu IQC chưa `COMPLETED`;
   *   `IQC_COMPLETED` vẫn kiểm lại để chống lệch.
   * - `buildReceiptPostingLines` trừ SL đã trả NCC (`POSTED`) khỏi từng dòng: hàng NG chưa từng
   *   thật sự vào tồn thì không được cộng.
   * - Phiếu `PRODUCTION` nhận `countedLines`: SL thực đếm từng dòng (không vượt SL trên phiếu,
   *   `applyCountedQuantities`); phiếu khác bỏ qua tham số này.
   *
   * See `docs/CODEMAPS/inventory.md`. */
  async postInventoryReceipt(
    receiptId: string,
    userId: string,
    stockKind: ReceiptStockKind,
    countedLines?: PostFinishedGoodsReceiptLineReq[],
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const inventoryReceipt = await this.getInventoryReceiptForUpdate(
        tx,
        receiptId,
        stockKind,
      );

      if (
        inventoryReceipt.status === InventoryDocumentStatus.PENDING_IQC ||
        inventoryReceipt.status === InventoryDocumentStatus.IQC_COMPLETED
      ) {
        await this.ensureReceiptIqcCompleted(tx, receiptId);
      } else if (
        inventoryReceipt.status !== InventoryDocumentStatus.PENDING_RECEIPT
      ) {
        throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
      }

      const purchaseOrderIdsByReceiptId = await getPurchaseOrderIdsByReceiptIds(
        tx,
        [receiptId],
      );
      const receiptPurchaseOrderIds =
        purchaseOrderIdsByReceiptId.get(receiptId) ?? [];
      await this.ensurePurchaseOrdersOrdered(receiptPurchaseOrderIds, tx);

      await this.applyCountedQuantities(
        tx,
        inventoryReceipt,
        countedLines,
        userId,
      );

      const itemsToPost = await tx.query.inventoryReceiptItems.findMany({
        where: { receiptId },
      });

      await this.inventoryPostingService.postDocument(tx, {
        referenceType: InventoryReferenceType.INVENTORY_RECEIPT,
        referenceId: receiptId,
        transactionDate: inventoryReceipt.receiptDate,
        createdBy: userId,
        lines: await this.buildReceiptPostingLines(
          tx,
          inventoryReceipt,
          itemsToPost,
        ),
      });

      await tx
        .update(inventoryReceipts)
        .set({
          status: InventoryDocumentStatus.POSTED,
          postedBy: userId,
          postedAt: new Date(),
        })
        .where(eq(inventoryReceipts.id, receiptId));

      if (
        inventoryReceipt.receiptType === InventoryReceiptType.PRODUCTION &&
        inventoryReceipt.productionJobId
      ) {
        await this.closeJobIfFullyReceived(
          tx,
          inventoryReceipt.productionJobId,
          userId,
        );
      }
    });
  }

  /** Kho nhập SL thực đếm cho phiếu `PRODUCTION` (sau OQC): ghi đè SL dòng phiếu bằng SL thực đếm,
   * phần thiếu tự thành NCR (`createNcrFromReceiptShortage`) để Giám đốc duyệt rồi làm lại.
   *
   * Rules:
   * - Chỉ phiếu `PRODUCTION` gắn Job; dòng không có trong `countedLines` giữ nguyên SL.
   * - SL thực đếm lớn hơn SL trên phiếu -> `E332`; thiếu mà không có ghi chú -> `E333`.
   * - Đủ SL thì không đổi gì, chạy như trước. */
  private async applyCountedQuantities(
    tx: DbTransaction,
    inventoryReceipt: {
      id: string;
      receiptType: InventoryReceiptType;
      productionJobId: string | null;
    },
    countedLines: PostFinishedGoodsReceiptLineReq[] | undefined,
    userId: string,
  ): Promise<void> {
    if (
      !countedLines?.length ||
      inventoryReceipt.receiptType !== InventoryReceiptType.PRODUCTION ||
      !inventoryReceipt.productionJobId
    ) {
      return;
    }

    const receiptItems = await tx.query.inventoryReceiptItems.findMany({
      where: { receiptId: inventoryReceipt.id },
    });
    const receiptItemById = new Map(
      receiptItems.map((receiptItem) => [receiptItem.id, receiptItem]),
    );
    const countedItemIds = new Set(
      countedLines.map((countedLine) => countedLine.receiptItemId),
    );
    if (countedItemIds.size !== countedLines.length) {
      throw new AppException(ErrorCode.E100, HttpStatus.NOT_FOUND);
    }

    for (const countedLine of countedLines) {
      const receiptItem = receiptItemById.get(countedLine.receiptItemId);
      if (!receiptItem) {
        throw new AppException(ErrorCode.E100, HttpStatus.NOT_FOUND);
      }

      // Làm tròn theo scale của cột SL để so sánh không dính sai số dấu phẩy động.
      const shortageQuantity = roundDecimal(
        receiptItem.quantity - countedLine.actualQuantity,
      );
      if (shortageQuantity < 0) {
        throw new AppException(ErrorCode.E332, HttpStatus.BAD_REQUEST);
      }
      if (shortageQuantity === 0) {
        continue;
      }

      const shortageNote = countedLine.note?.trim();
      if (!shortageNote) {
        throw new AppException(ErrorCode.E333, HttpStatus.BAD_REQUEST);
      }

      await tx
        .update(inventoryReceiptItems)
        .set({ quantity: countedLine.actualQuantity, note: shortageNote })
        .where(eq(inventoryReceiptItems.id, receiptItem.id));

      await createNcrFromReceiptShortage(tx, {
        inventoryReceiptId: inventoryReceipt.id,
        productionJobId: inventoryReceipt.productionJobId,
        shortageQty: shortageQuantity,
        qualityStatus: receiptItem.qualityStatus,
        defectDescription: shortageNote,
        userId,
      });
    }
  }

  /** Job đứng ở `WAITING_DELIVERY` cho tới khi nhập kho đủ SL kế hoạch (có thể qua nhiều phiếu
   * nhỏ). `confirm` đã chặn (`E197`) tổng vượt `job.quantity` nên chỉ cần so `>=`. Đóng Job xong
   * mới xét đóng LSX (mọi Job anh em phải `COMPLETED`) rồi NCR gốc nếu có; Job chưa đủ không chặn
   * các Job khác của cùng LSX. */
  private async closeJobIfFullyReceived(
    tx: DbTransaction,
    productionJobId: string,
    userId: string,
  ): Promise<void> {
    const [job] = await tx
      .select({
        quantity: productionJobs.quantity,
        status: productionJobs.status,
        productionOrderId: productionJobs.productionOrderId,
      })
      .from(productionJobs)
      .where(eq(productionJobs.id, productionJobId));

    if (!job || job.status !== ProductionJobStatus.WAITING_DELIVERY) {
      return;
    }

    const received = await this.getConfirmedProductionQuantitiesByJobId(
      tx,
      productionJobId,
    );
    const receivedTotal = received.okQty + received.ngQty;

    // Phần NG đã chuyển sang NCR (sàng lọc OQC) chưa nhập kho TP của Job này (chỉ nhập khi OQC lại
    // đạt) — tính vào SL "đã xử lý" để Job gốc không kẹt `WAITING_DELIVERY`.
    const transferredToNcr = await getNcrTransferredQtyByJobId(
      tx,
      productionJobId,
    );
    // Công đoạn cuối thành phẩm đã đóng tay (thiếu SL có lý do) thì đích là SL đạt của nó, không
    // phải SL kế hoạch của Job — nếu không Job kẹt `WAITING_DELIVERY` vì hàng không bao giờ đủ.
    const finalOperation = await getJobFinalOperation(tx, productionJobId);
    const completionTarget = finalOperation?.manualClosedAt
      ? (finalOperation.completedQuantity ?? 0)
      : job.quantity;
    if (receivedTotal + transferredToNcr < completionTarget) {
      return;
    }

    const [closedJob] = await tx
      .update(productionJobs)
      .set({
        status: ProductionJobStatus.COMPLETED,
        completedBy: userId,
        completedAt: new Date(),
      })
      .where(
        and(
          eq(productionJobs.id, productionJobId),
          eq(productionJobs.status, ProductionJobStatus.WAITING_DELIVERY),
        ),
      )
      .returning({ id: productionJobs.id });

    // Guard bắt buộc, không cosmetic — 2 phiếu nhập gần như đồng thời cùng qua được check
    // `job.status !== WAITING_DELIVERY` ở đầu hàm trước khi UPDATE trên thật sự chốt; thiếu nó,
    // lượt thua vẫn chạy tiếp và ghi trùng dòng log COMPLETED (cả Job lẫn LSX ở cascade dưới).
    if (!closedJob) {
      return;
    }

    await tx.insert(productionJobLogs).values({
      productionJobId,
      action: ProductionJobLogAction.COMPLETED,
      content: finalOperation?.manualClosedAt
        ? 'Đã nhập kho đủ SL đạt của công đoạn cuối đóng tay — hoàn thành Job'
        : 'Đã nhập kho đủ SL kế hoạch — hoàn thành Job',
      performedBy: userId,
    });

    // Job vừa đóng ở trên đã UPDATE trong cùng transaction nên đọc lại đã thấy `COMPLETED`.
    await completeProductionOrderIfJobsDone(tx, job.productionOrderId, userId);
  }

  /** Trừ SL đã trả NCC (`supplier_returns` `POSTED`) khỏi từng dòng trước khi ghi bút toán, vì hàng
   * NG bị trả không được cộng vào tồn.
   *
   * Rules:
   * - Dòng bị trừ về 0 thì bỏ hẳn (`chk_inventory_transactions_quantity_sign` cấm dòng 0/âm).
   * - Số đã trả tính theo đúng dòng phiếu (`supplier_returns.inventory_receipt_item_id`), nên cùng
   *   một vật tư ở hai dòng (hai PO) không trừ lẫn nhau.
   *
   * See `docs/CODEMAPS/inventory.md`. */
  private async buildReceiptPostingLines(
    tx: DbTransaction,
    inventoryReceipt: Pick<InventoryReceiptSelect, 'id' | 'receiptType'>,
    itemsToPost: Pick<
      InventoryReceiptItemSelect,
      'id' | 'itemId' | 'quantity' | 'qualityStatus'
    >[],
  ): Promise<InventoryPostingLine[]> {
    const returnedByReceiptItemId = await getReturnedQuantityByReceiptItemId(
      tx,
      inventoryReceipt.id,
    );

    const lines: InventoryPostingLine[] = [];

    for (const item of itemsToPost) {
      const netQuantity = Math.max(
        item.quantity - (returnedByReceiptItemId.get(item.id) ?? 0),
        0,
      );

      if (netQuantity <= 0) {
        continue;
      }

      lines.push({
        itemId: item.itemId,
        qualityStatus: item.qualityStatus,
        signedQuantity: netQuantity,
        type: receiptTypeTransactionType[inventoryReceipt.receiptType],
      });
    }

    return lines;
  }

  /** Phiếu chưa ghi sổ -> `CANCELLED`, kéo theo huỷ các phiếu IQC (và phiếu trả NCC nháp) sinh từ
   * phiếu này (`cancelReceiptInspections`). Chưa chạm kho nên không có bút toán nào để đảo. */
  async cancelInventoryReceipt(
    receiptId: string,
    stockKind: ReceiptStockKind,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const inventoryReceipt = await this.getInventoryReceiptForUpdate(
        tx,
        receiptId,
        stockKind,
      );

      if (inventoryReceipt.status === InventoryDocumentStatus.CANCELLED) {
        throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
      }

      // Phiếu `POSTED` bất biến; muốn đảo hàng đã nhập thì dùng phiếu trả NCC.
      if (inventoryReceipt.status === InventoryDocumentStatus.POSTED) {
        throw new AppException(ErrorCode.E289, HttpStatus.CONFLICT);
      }

      await cancelReceiptInspections(tx, receiptId);

      await tx
        .update(inventoryReceipts)
        .set({ status: InventoryDocumentStatus.CANCELLED })
        .where(eq(inventoryReceipts.id, receiptId));
    });
  }

  /** Mặt hàng của mỗi dòng phải tồn tại (`E100`) và đúng loại kho của phiếu (`E331`): phiếu thành
   * phẩm chỉ chứa mặt hàng `FG`; phiếu vật tư không chứa `FG` và không phải loại `PRODUCTION`. Trả
   * về `itemId -> unitId gốc` để mặc định `unitId` khi payload không gửi. */
  private async ensureItemsValid(
    itemsToValidate: InventoryReceiptItemReq[],
    receiptType: InventoryReceiptType,
    stockKind: ReceiptStockKind,
  ): Promise<Map<string, string>> {
    const itemIds = [...new Set(itemsToValidate.map((item) => item.itemId))];

    const found = await this.db.query.items.findMany({
      columns: { id: true, unitId: true, type: true },
      where: { id: { in: itemIds }, deletedAt: { isNull: true } },
    });
    const foundIds = new Set(found.map((item) => item.id));

    for (const item of itemsToValidate) {
      if (!foundIds.has(item.itemId)) {
        throw new AppException(ErrorCode.E100, HttpStatus.NOT_FOUND);
      }
    }

    const isFinishedGoodsReceipt =
      stockKind === ReceiptStockKind.FINISHED_GOODS;
    const matchesStockKind = found.every(
      (item) => (item.type === ItemType.FG) === isFinishedGoodsReceipt,
    );
    const isProductionInMaterialReceipt =
      receiptType === InventoryReceiptType.PRODUCTION &&
      !isFinishedGoodsReceipt;

    if (!matchesStockKind || isProductionInMaterialReceipt) {
      throw new AppException(ErrorCode.E331, HttpStatus.BAD_REQUEST);
    }

    return new Map(found.map((item) => [item.id, item.unitId]));
  }

  private async ensureReferencesValid(body: {
    supplierId?: string | null;
    partnerId?: string | null;
    purchaseRequestId?: string | null;
    productionOrderId?: string | null;
    productionJobId?: string | null;
  }): Promise<void> {
    const [supplier, partner, purchaseRequest, productionOrder, productionJob] =
      await Promise.all([
        body.supplierId
          ? this.db
              .select({ id: suppliers.id })
              .from(suppliers)
              .where(
                and(
                  eq(suppliers.id, body.supplierId),
                  isNull(suppliers.deletedAt),
                ),
              )
              .limit(1)
              .then((rows) => rows.length > 0)
          : Promise.resolve(true),
        body.partnerId
          ? this.db
              .select({ id: businessPartners.id })
              .from(businessPartners)
              .where(
                and(
                  eq(businessPartners.id, body.partnerId),
                  isNull(businessPartners.deletedAt),
                ),
              )
              .limit(1)
              .then((rows) => rows.length > 0)
          : Promise.resolve(true),
        body.purchaseRequestId
          ? this.db
              .select({ id: purchaseRequests.id })
              .from(purchaseRequests)
              .where(eq(purchaseRequests.id, body.purchaseRequestId))
              .limit(1)
              .then((rows) => rows.length > 0)
          : Promise.resolve(true),
        body.productionOrderId
          ? this.db
              .select({ id: productionOrders.id })
              .from(productionOrders)
              .where(eq(productionOrders.id, body.productionOrderId))
              .limit(1)
              .then((rows) => rows.length > 0)
          : Promise.resolve(true),
        body.productionJobId
          ? this.db
              .select({ id: productionJobs.id })
              .from(productionJobs)
              .where(eq(productionJobs.id, body.productionJobId))
              .limit(1)
              .then((rows) => rows.length > 0)
          : Promise.resolve(true),
      ]);

    if (
      !supplier ||
      !partner ||
      !purchaseRequest ||
      !productionOrder ||
      !productionJob
    ) {
      throw new AppException(ErrorCode.E107, HttpStatus.BAD_REQUEST);
    }
  }

  /** `reason` chỉ có nghĩa với loại trong `RECEIPT_TYPES_WITH_REASON`; loại khác luôn lưu `null`. */
  private effectiveReason(
    receiptType: InventoryReceiptType,
    reason: string | null | undefined,
  ): string | null {
    return RECEIPT_TYPES_WITH_REASON.has(receiptType)
      ? (reason?.trim() ?? null)
      : null;
  }

  /**
   * Ngày chứng từ chỉ nằm trong `MAX_RECEIPT_BACKDATE_DAYS` ngày gần nhất tính đến hôm nay (giờ VN).
   *
   * Rules:
   * - Khi sửa, chỉ kiểm tra lúc ngày bị đổi để phiếu nháp cũ vẫn lưu được các thay đổi khác.
   * - Phiếu PRODUCTION tự tạo (`createProductionReceiptForJob`) không đi qua đây.
   */
  private ensureReceiptDateAllowed(receiptDate: Date): void {
    const receiptDay = Date.UTC(
      receiptDate.getUTCFullYear(),
      receiptDate.getUTCMonth(),
      receiptDate.getUTCDate(),
    );
    const today = vnToday();
    const earliestDay = addDays(today, -MAX_RECEIPT_BACKDATE_DAYS).getTime();
    if (receiptDay < earliestDay || receiptDay > today.getTime()) {
      throw new AppException(ErrorCode.E335, HttpStatus.UNPROCESSABLE_ENTITY);
    }
  }

  /** `receiptType = OTHER` ("Nhập từ khác"): bắt buộc `reason` (`E293`); không có đối tác nên cấm
   * gắn NCC / khách hàng / dòng PO / Job (`E294`). `update` truyền giá trị hiệu lực (payload
   * mới nếu có, không thì giá trị cũ). */
  private ensureOtherReceiptShape(
    receipt: {
      receiptType: InventoryReceiptType;
      reason?: string | null;
      supplierId?: string | null;
      partnerId?: string | null;
      productionJobId?: string | null;
    },
    lines: { purchaseOrderItemId?: string | null }[],
  ): void {
    if (receipt.receiptType !== InventoryReceiptType.OTHER) {
      return;
    }

    if (!receipt.reason?.trim()) {
      throw new AppException(ErrorCode.E293, HttpStatus.BAD_REQUEST);
    }
    if (
      receipt.supplierId ||
      receipt.partnerId ||
      receipt.productionJobId ||
      lines.some((line) => line.purchaseOrderItemId)
    ) {
      throw new AppException(ErrorCode.E294, HttpStatus.BAD_REQUEST);
    }
  }

  private ensureSupplierPartnerExclusive(body: {
    supplierId?: string | null;
    partnerId?: string | null;
  }): void {
    if (body.supplierId && body.partnerId) {
      throw new AppException(ErrorCode.E253, HttpStatus.BAD_REQUEST);
    }
  }

  /** `receiptType = PRODUCTION` bắt buộc gắn `productionJobId` (`E179`), nếu không gate nhập kho
   * thành phẩm theo OQC (`docs/CODEMAPS/inventory.md`) bị bỏ qua hoàn toàn. `update` truyền giá trị
   * hiệu lực (payload mới nếu có, không thì giá trị cũ); hàm này không tự suy. */
  private ensureProductionJobRequired(
    receiptType: InventoryReceiptType,
    productionJobId: string | null | undefined,
  ): void {
    if (receiptType === InventoryReceiptType.PRODUCTION && !productionJobId) {
      throw new AppException(ErrorCode.E179, HttpStatus.BAD_REQUEST);
    }
  }

  /** PO của dòng phiếu phải còn `ORDERED` (`E145`). `create`/`update` kiểm lúc lưu nháp, `confirm`/
   * `post` kiểm lại vì PO có thể bị huỷ sau đó. */
  private async ensurePurchaseOrdersOrdered(
    purchaseOrderIds: string[],
    executor: Database | DbTransaction = this.db,
  ): Promise<void> {
    if (!purchaseOrderIds.length) {
      return;
    }

    const receiptPurchaseOrders = await executor
      .select({
        status: purchaseOrders.status,
        closedAt: purchaseOrders.closedAt,
      })
      .from(purchaseOrders)
      .where(inArray(purchaseOrders.id, purchaseOrderIds));

    if (receiptPurchaseOrders.length !== purchaseOrderIds.length) {
      throw new AppException(ErrorCode.E121, HttpStatus.NOT_FOUND);
    }
    if (
      receiptPurchaseOrders.some(
        (purchaseOrder) => purchaseOrder.status !== PurchaseOrderStatus.ORDERED,
      )
    ) {
      throw new AppException(ErrorCode.E145, HttpStatus.BAD_REQUEST);
    }
    if (receiptPurchaseOrders.some((purchaseOrder) => purchaseOrder.closedAt)) {
      throw new AppException(ErrorCode.E388, HttpStatus.CONFLICT);
    }
  }

  /** Dòng có `purchaseOrderItemId` phải thuộc PO còn `ORDERED` (`E145`), mọi PO của một phiếu phải
   * cùng nhà cung cấp (`E334`) và là NCC của phiếu (`E342`), còn vật tư của dòng phiếu phải đúng vật
   * tư của dòng PO (`E343`). Dòng PO không tồn tại là `E123`. */
  private async ensurePurchaseOrderItemsValid(
    itemsToValidate: InventoryReceiptItemReq[],
    receiptSupplierId: string | null | undefined,
  ): Promise<Set<string>> {
    const purchaseOrderItemIds = [
      ...new Set(
        itemsToValidate
          .map((item) => item.purchaseOrderItemId)
          .filter((id): id is string => id !== undefined),
      ),
    ];

    if (!purchaseOrderItemIds.length) {
      return new Set();
    }

    const found = await this.db
      .select({
        id: purchaseOrderItems.id,
        purchaseOrderId: purchaseOrderItems.purchaseOrderId,
        quotationUnit: purchaseOrderItems.quotationUnit,
        itemId: purchaseRequestItems.itemId,
        supplierId: purchaseOrders.supplierId,
        status: purchaseOrders.status,
        closedAt: purchaseOrders.closedAt,
      })
      .from(purchaseOrderItems)
      .innerJoin(
        purchaseOrders,
        eq(purchaseOrders.id, purchaseOrderItems.purchaseOrderId),
      )
      .innerJoin(
        purchaseRequestItems,
        eq(purchaseRequestItems.id, purchaseOrderItems.purchaseRequestItemId),
      )
      .where(inArray(purchaseOrderItems.id, purchaseOrderItemIds));

    if (found.length !== purchaseOrderItemIds.length) {
      throw new AppException(ErrorCode.E123, HttpStatus.NOT_FOUND);
    }
    if (found.some((item) => item.status !== PurchaseOrderStatus.ORDERED)) {
      throw new AppException(ErrorCode.E145, HttpStatus.BAD_REQUEST);
    }
    if (found.some((item) => item.closedAt)) {
      throw new AppException(ErrorCode.E388, HttpStatus.CONFLICT);
    }
    if (new Set(found.map((item) => item.supplierId)).size > 1) {
      throw new AppException(ErrorCode.E334, HttpStatus.BAD_REQUEST);
    }
    if (receiptSupplierId && found[0].supplierId !== receiptSupplierId) {
      throw new AppException(ErrorCode.E342, HttpStatus.BAD_REQUEST);
    }
    const itemIdByPurchaseOrderItemId = new Map(
      found.map((purchaseOrderItem) => [
        purchaseOrderItem.id,
        purchaseOrderItem.itemId,
      ]),
    );
    const hasItemMismatch = itemsToValidate.some(
      (item) =>
        item.purchaseOrderItemId &&
        itemIdByPurchaseOrderItemId.get(item.purchaseOrderItemId) !==
          item.itemId,
    );
    if (hasItemMismatch) {
      throw new AppException(ErrorCode.E343, HttpStatus.BAD_REQUEST);
    }

    // Dòng PO có ĐVBG thì dòng phiếu nhập phải ghi SL thực tế theo ĐVBG (`E315`).
    const quotationUnitPurchaseOrderItemIds = new Set(
      found.filter((item) => item.quotationUnit).map((item) => item.id),
    );
    for (const item of itemsToValidate) {
      if (
        item.purchaseOrderItemId &&
        quotationUnitPurchaseOrderItemIds.has(item.purchaseOrderItemId) &&
        item.quotationQuantity === undefined
      ) {
        throw new AppException(ErrorCode.E315, HttpStatus.UNPROCESSABLE_ENTITY);
      }
    }

    return quotationUnitPurchaseOrderItemIds;
  }

  /** SL cộng dồn của mọi phiếu đã `confirm` trỏ cùng một dòng PO, cộng SL của payload đang xét,
   * không được vượt SL đặt của dòng đó (`E154`). `DRAFT` không tính vì nháp có thể không bao giờ
   * được xác nhận. Nhận `Database | DbTransaction` vì đây là đọc thuần, gọi từ cả `create`/`update`
   * (ngoài transaction) lẫn `confirm` (trong transaction). */
  private async ensureReceiptQuantitiesWithinOrdered(
    db: Database | DbTransaction,
    itemsToValidate: {
      purchaseOrderItemId?: string | null;
      quantity: number;
    }[],
  ): Promise<void> {
    const payloadByPoItemId = new Map<string, number>();
    for (const item of itemsToValidate) {
      if (!item.purchaseOrderItemId) {
        continue;
      }
      payloadByPoItemId.set(
        item.purchaseOrderItemId,
        (payloadByPoItemId.get(item.purchaseOrderItemId) ?? 0) + item.quantity,
      );
    }

    if (!payloadByPoItemId.size) {
      return;
    }

    const poItemIds = [...payloadByPoItemId.keys()];

    const [orderedPoItems, receivedByPoItemId] = await Promise.all([
      db.query.purchaseOrderItems.findMany({
        columns: { id: true, quantity: true },
        where: { id: { in: poItemIds } },
      }),
      getReceivedQuantityByPurchaseOrderItemId(db, {
        purchaseOrderItemIds: poItemIds,
        statuses: InventoryReceiptsService.CONFIRMED_STATUSES,
      }),
    ]);

    const orderedByPoItemId = new Map(
      orderedPoItems.map((poItem) => [poItem.id, poItem.quantity]),
    );

    for (const [poItemId, payloadQuantity] of payloadByPoItemId) {
      const ordered = orderedByPoItemId.get(poItemId) ?? 0;
      const received = receivedByPoItemId.get(poItemId) ?? 0;
      if (received + payloadQuantity > ordered) {
        throw new AppException(ErrorCode.E154, HttpStatus.BAD_REQUEST);
      }
    }
  }

  /** Gate nhập kho thành phẩm theo QC, chỉ chạy khi `receiptType = PRODUCTION`.
   *
   * Rules:
   * - Thiếu `productionJobId` thì chặn `E179` (phiếu cũ từ trước ràng buộc; cột không `NOT NULL`
   *   ở DB, chỉ service-enforced).
   * - Mọi dòng phải cùng `itemId` với Job (`E107`).
   * - Job phải có >= 1 dòng QC (OQC công đoạn cuối + IQC công đoạn `OUTSOURCE`, hợp nhất qua
   *   `getJobQcCoverage`) và không còn IQC chưa `COMPLETED` (`E196`).
   * - Job có node FG phải có >= 1 phiếu OQC `COMPLETED` (`E209`).
   * - Công đoạn cuối đi qua OQC: SL nhập (cộng dồn các phiếu `PRODUCTION` khác đã `confirm` và phiếu
   *   này) không vượt Σ SL các lô OQC đã đạt (`E196`); lô OQC khác đang dở không chặn phần đã đạt.
   * - Job không có OQC (sản phẩm không có công đoạn — lỗ hổng đã biết): còn dòng QC nào chưa
   *   `COMPLETED` là chặn (`E196`).
   * - SL nhập không vượt `production_jobs.quantity` (`E197`).
   *
   * See `docs/CODEMAPS/inventory.md` ("Production receipt and job closure"), `quality.md`. */
  private async ensureProductionReceiptOqcCleared(
    tx: DbTransaction,
    inventoryReceipt: Pick<InventoryReceiptSelect, 'id' | 'productionJobId'>,
    itemsToValidate: Pick<
      InventoryReceiptItemSelect,
      'itemId' | 'quantity' | 'qualityStatus'
    >[],
  ): Promise<void> {
    if (!inventoryReceipt.productionJobId) {
      throw new AppException(ErrorCode.E179, HttpStatus.BAD_REQUEST);
    }

    const job = await tx.query.productionJobs.findFirst({
      columns: { itemId: true, quantity: true },
      where: { id: inventoryReceipt.productionJobId },
    });

    if (!job) {
      throw new AppException(ErrorCode.E082, HttpStatus.NOT_FOUND);
    }

    const thisReceipt: QualityQuantities = { okQty: 0, ngQty: 0 };
    for (const item of itemsToValidate) {
      if (item.itemId !== job.itemId) {
        throw new AppException(ErrorCode.E107, HttpStatus.BAD_REQUEST);
      }
      if (item.qualityStatus === StockQualityStatus.NG) {
        thisReceipt.ngQty += item.quantity;
      } else {
        thisReceipt.okQty += item.quantity;
      }
    }

    const [coverage, finalOperation, receivedSoFar] = await Promise.all([
      getJobQcCoverage(tx, inventoryReceipt.productionJobId),
      getJobFinalOperation(tx, inventoryReceipt.productionJobId),
      this.getConfirmedProductionQuantitiesByJobId(
        tx,
        inventoryReceipt.productionJobId,
        inventoryReceipt.id,
      ),
    ]);

    if (coverage.total === 0 || coverage.openIqc > 0) {
      throw new AppException(ErrorCode.E196, HttpStatus.BAD_REQUEST);
    }

    if (coverage.hasFinalAssembly && coverage.finalCompleted === 0) {
      throw new AppException(ErrorCode.E209, HttpStatus.BAD_REQUEST);
    }

    if (finalOperation?.operationId) {
      const [receivable, shortage] = await Promise.all([
        getReceivableOqcQuantitiesByJobId(tx, inventoryReceipt.productionJobId),
        // SL kho đã đếm thiếu do NCR `RECEIPT` xử lý, không nhập lại qua phiếu tay.
        getReceiptShortageQtyByJobId(tx, inventoryReceipt.productionJobId),
      ]);
      // Từng ngăn so với phần OQC đạt của ngăn đó: phần NG không nhập lại thành OK qua phiếu tay.
      const isOkOver =
        receivedSoFar.okQty + shortage.okQty + thisReceipt.okQty >
        receivable.okQty;
      const isNgOver =
        receivedSoFar.ngQty + shortage.ngQty + thisReceipt.ngQty >
        receivable.ngQty;
      if (isOkOver || isNgOver) {
        throw new AppException(ErrorCode.E196, HttpStatus.BAD_REQUEST);
      }
    } else if (coverage.open > 0) {
      throw new AppException(ErrorCode.E196, HttpStatus.BAD_REQUEST);
    }

    if (
      receivedSoFar.okQty +
        receivedSoFar.ngQty +
        thisReceipt.okQty +
        thisReceipt.ngQty >
      job.quantity
    ) {
      throw new AppException(ErrorCode.E197, HttpStatus.BAD_REQUEST);
    }
  }

  /** Σ SL theo ngăn OK / NG các phiếu nhập `PRODUCTION` đã `confirm` (`CONFIRMED_STATUSES`) của
   * Job. `excludeReceiptId` dùng ở gate lúc confirm (`ensureProductionReceiptOqcCleared`) để loại
   * chính phiếu đang xét; bỏ trống ở `closeJobIfFullyReceived` vì phiếu đang post đã nằm trong
   * `CONFIRMED_STATUSES`. */
  private async getConfirmedProductionQuantitiesByJobId(
    tx: DbTransaction,
    productionJobId: string,
    excludeReceiptId?: string,
  ): Promise<QualityQuantities> {
    const [row] = await tx
      .select({
        okQty:
          sql<number>`coalesce(sum(${inventoryReceiptItems.quantity}) filter (where ${inventoryReceiptItems.qualityStatus} = ${StockQualityStatus.OK}), 0)`.mapWith(
            Number,
          ),
        ngQty:
          sql<number>`coalesce(sum(${inventoryReceiptItems.quantity}) filter (where ${inventoryReceiptItems.qualityStatus} = ${StockQualityStatus.NG}), 0)`.mapWith(
            Number,
          ),
      })
      .from(inventoryReceiptItems)
      .innerJoin(
        inventoryReceipts,
        eq(inventoryReceipts.id, inventoryReceiptItems.receiptId),
      )
      .where(
        and(
          eq(inventoryReceipts.productionJobId, productionJobId),
          inArray(
            inventoryReceipts.status,
            InventoryReceiptsService.CONFIRMED_STATUSES,
          ),
          excludeReceiptId
            ? ne(inventoryReceipts.id, excludeReceiptId)
            : undefined,
        ),
      );

    return row ?? { okQty: 0, ngQty: 0 };
  }

  /** Nguồn (NCC/khách hàng) của phiếu IQC sinh ra khi `confirm`: ưu tiên `supplierId`, rồi `partnerId`
   * (phiếu `RETURN` gắn khách hàng), rồi NCC của PO ở các dòng phiếu (cùng một NCC, `E334`).
   * Không suy được nguồn nào thì `E152`; riêng `OTHER` (không đối tác) trả cả hai `null`. */
  private async resolveIqcSourceIds(
    tx: DbTransaction,
    inventoryReceipt: Pick<
      InventoryReceiptSelect,
      'receiptType' | 'supplierId' | 'partnerId'
    >,
    purchaseOrderIds: string[],
  ): Promise<IqcSourceIds> {
    // "Nhập từ khác" không có đối tác — phiếu IQC không gắn NCC/khách (cột nullable), thay vì `E152`.
    if (inventoryReceipt.receiptType === InventoryReceiptType.OTHER) {
      return { supplierId: null, partnerId: null };
    }

    if (inventoryReceipt.supplierId) {
      return {
        supplierId: inventoryReceipt.supplierId,
        partnerId: null,
      };
    }

    if (inventoryReceipt.partnerId) {
      return {
        supplierId: null,
        partnerId: inventoryReceipt.partnerId,
      };
    }

    if (purchaseOrderIds.length) {
      const [purchaseOrder] = await tx
        .select({ supplierId: purchaseOrders.supplierId })
        .from(purchaseOrders)
        .where(inArray(purchaseOrders.id, purchaseOrderIds))
        .limit(1);
      if (purchaseOrder?.supplierId) {
        return { supplierId: purchaseOrder.supplierId, partnerId: null };
      }
    }

    throw new AppException(ErrorCode.E152, HttpStatus.BAD_REQUEST);
  }

  /** `post` phiếu `PENDING_IQC`/`IQC_COMPLETED` chỉ chạy khi mọi phiếu IQC gắn với nó đã `COMPLETED`;
   * chưa có phiếu IQC nào cũng là `E153`. */
  private async ensureReceiptIqcCompleted(
    tx: DbTransaction,
    receiptId: string,
  ): Promise<void> {
    const completed = await areReceiptIqcInspectionsCompleted(tx, receiptId);

    if (!completed) {
      throw new AppException(ErrorCode.E153, HttpStatus.CONFLICT);
    }
  }

  /** Khoá dòng phiếu (`FOR UPDATE`) rồi trả về — chỉ gọi bên trong transaction, bằng chính `tx`,
   * vì khoá nhả ngay khi transaction kết thúc. Nhờ đó hai lệnh `post`/`cancel` gọi trùng lên cùng
   * phiếu không cùng lọt qua kiểm trạng thái và cộng tồn hai lần. */
  private async getInventoryReceiptForUpdate(
    tx: DbTransaction,
    receiptId: string,
    stockKind: ReceiptStockKind,
  ) {
    const [inventoryReceipt] = await tx
      .select()
      .from(inventoryReceipts)
      .where(
        and(
          eq(inventoryReceipts.id, receiptId),
          eq(inventoryReceipts.stockKind, stockKind),
        ),
      )
      .for('update');

    if (!inventoryReceipt) {
      throw new AppException(ErrorCode.E096, HttpStatus.NOT_FOUND);
    }

    return inventoryReceipt;
  }

  private async ensureReceiptExists(
    receiptId: string,
    stockKind: ReceiptStockKind,
  ) {
    const existing = await this.db.query.inventoryReceipts.findFirst({
      where: { id: receiptId, stockKind },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E096, HttpStatus.NOT_FOUND);
    }

    return existing;
  }

  private async ensureReceiptDraft(
    receiptId: string,
    stockKind: ReceiptStockKind,
  ) {
    const inventoryReceipt = await this.ensureReceiptExists(
      receiptId,
      stockKind,
    );

    if (inventoryReceipt.status !== InventoryDocumentStatus.DRAFT) {
      throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
    }

    return inventoryReceipt;
  }
}
