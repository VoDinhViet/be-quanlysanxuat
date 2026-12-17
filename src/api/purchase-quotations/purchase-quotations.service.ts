import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import {
  and,
  count,
  eq,
  exists,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { moneyDecimals, roundDecimal } from '../../common/utils/decimal.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { exclusiveEndOfDay, startOfVnDay } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  Currency,
  items,
  PurchaseQuotationItemAllocationSelect,
  PurchaseQuotationStatus,
  PurchaseRequestItemSelect,
  PurchaseRequestSelect,
  PurchaseRequestStatus,
  purchaseRequestItems,
  purchaseRequests,
  purchaseQuotationItemAllocations,
  purchaseQuotationItems,
  purchaseQuotationItemSuppliers,
  purchaseQuotationItemSupplierFiles,
  purchaseQuotations,
  suppliers,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service.js';
import type { PendingPurchaseOrder } from '../purchase-orders/types/pending-order.type.js';
import type { ApproveQuotationSelectedSupplierReq } from './schemas/approve-quotation-selected-supplier.req.schema.js';
import type { ApproveQuotationReq } from './schemas/approve-quotation.req.schema.js';
import type { CreateQuotationItemReq } from './schemas/create-quotation-item.req.schema.js';
import type { CreateQuotationItemSupplierReq } from './schemas/create-quotation-item-supplier.req.schema.js';
import type { CreateQuotationReq } from './schemas/create-quotation.req.schema.js';
import type { GetQuotationsReq } from './schemas/get-quotations.req.schema.js';
import { PageQuotationResDto } from './dto/page-quotation.res.dto.js';
import { QuotationItemResDto } from './dto/quotation-item.res.dto.js';
import { QuotationResDto } from './dto/quotation.res.dto.js';
import type { CancelQuotationReq } from './schemas/cancel-quotation.req.schema.js';
import type { RejectQuotationReq } from './schemas/reject-quotation.req.schema.js';
import type { UpdateQuotationReq } from './schemas/update-quotation.req.schema.js';
import type { GetQuotationLastPurchasesReq } from './schemas/get-quotation-last-purchases.req.schema.js';
import { QuotationLastPurchaseResDto } from './dto/quotation-last-purchase.res.dto.js';
import { lastPurchaseQuery } from './purchase-quotations.query.js';
import { FilesService } from '../files/files.service.js';

type QuotationAllocationDetail = PurchaseQuotationItemAllocationSelect & {
  purchaseRequest: PurchaseRequestSelect;
  purchaseRequestItem: PurchaseRequestItemSelect;
};

/** RFQ còn sửa và gửi duyệt được: `REJECTED` sửa xong tự về `DRAFT`, hoặc gửi duyệt lại thẳng. */
const EDITABLE_STATUSES: PurchaseQuotationStatus[] = [
  PurchaseQuotationStatus.DRAFT,
  PurchaseQuotationStatus.REJECTED,
];

@Injectable()
export class PurchaseQuotationsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly purchaseOrdersService: PurchaseOrdersService,
    private readonly filesService: FilesService,
  ) {}

  async getQuotations(
    query: GetQuotationsReq,
  ): Promise<OffsetPaginatedDto<PageQuotationResDto>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const supplyKeyword = query.supplyKeyword
      ? containsPattern(query.supplyKeyword)
      : undefined;

    // `findMany` đặt bí danh cho bảng gốc nên điều kiện của ô tìm chung là các truy vấn con độc
    // lập trả về id báo giá, không dùng `exists` tương quan.
    const keywordConditionOf = (table: typeof purchaseQuotations) =>
      keyword
        ? or(
            unaccentILike(table.code, keyword),
            inArray(
              table.id,
              this.db
                .select({ id: purchaseQuotationItems.quotationId })
                .from(purchaseQuotationItems)
                .innerJoin(items, eq(items.id, purchaseQuotationItems.itemId))
                .where(
                  or(
                    unaccentILike(items.name, keyword),
                    unaccentILike(items.code, keyword),
                  ),
                ),
            ),
            inArray(
              table.id,
              this.db
                .select({ id: purchaseQuotationItems.quotationId })
                .from(purchaseQuotationItems)
                .innerJoin(
                  purchaseQuotationItemAllocations,
                  eq(
                    purchaseQuotationItemAllocations.quotationItemId,
                    purchaseQuotationItems.id,
                  ),
                )
                .innerJoin(
                  purchaseRequestItems,
                  eq(
                    purchaseRequestItems.id,
                    purchaseQuotationItemAllocations.purchaseRequestItemId,
                  ),
                )
                .innerJoin(
                  purchaseRequests,
                  eq(
                    purchaseRequests.id,
                    purchaseRequestItems.purchaseRequestId,
                  ),
                )
                .where(unaccentILike(purchaseRequests.code, keyword)),
            ),
          )
        : undefined;

    const filtersOf = (table: typeof purchaseQuotations) =>
      and(
        keywordConditionOf(table),
        query.status ? eq(table.status, query.status) : undefined,
        query.createdBy ? eq(table.createdBy, query.createdBy) : undefined,
        query.purchaseRequestId || query.supplierId || supplyKeyword
          ? inArray(
              table.id,
              this.db
                .select({ id: purchaseQuotationItems.quotationId })
                .from(purchaseQuotationItems)
                .innerJoin(items, eq(items.id, purchaseQuotationItems.itemId))
                .where(
                  and(
                    supplyKeyword
                      ? or(
                          unaccentILike(items.name, supplyKeyword),
                          unaccentILike(items.code, supplyKeyword),
                        )
                      : undefined,
                    query.purchaseRequestId
                      ? exists(
                          this.db
                            .select({ one: sql`1` })
                            .from(purchaseQuotationItemAllocations)
                            .innerJoin(
                              purchaseRequestItems,
                              eq(
                                purchaseRequestItems.id,
                                purchaseQuotationItemAllocations.purchaseRequestItemId,
                              ),
                            )
                            .where(
                              and(
                                eq(
                                  purchaseQuotationItemAllocations.quotationItemId,
                                  purchaseQuotationItems.id,
                                ),
                                eq(
                                  purchaseRequestItems.purchaseRequestId,
                                  query.purchaseRequestId,
                                ),
                              ),
                            ),
                        )
                      : undefined,
                    query.supplierId
                      ? exists(
                          this.db
                            .select({ one: sql`1` })
                            .from(purchaseQuotationItemSuppliers)
                            .where(
                              and(
                                eq(
                                  purchaseQuotationItemSuppliers.quotationItemId,
                                  purchaseQuotationItems.id,
                                ),
                                eq(
                                  purchaseQuotationItemSuppliers.supplierId,
                                  query.supplierId,
                                ),
                              ),
                            ),
                        )
                      : undefined,
                  ),
                ),
            )
          : undefined,
        query.startDate
          ? gte(table.createdAt, startOfVnDay(query.startDate))
          : undefined,
        query.endDate
          ? lt(table.createdAt, exclusiveEndOfDay(query.endDate))
          : undefined,
      );

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.purchaseQuotations.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: query.limit,
        offset: getOffset(query),
        orderBy: { createdAt: 'desc' },
        with: {
          creatorBy: true,
          senderBy: true,
          approverBy: true,
        },
      }),
      this.db
        .select({ total: count() })
        .from(purchaseQuotations)
        .where(filtersOf(purchaseQuotations)),
    ]);

    const itemCountRows = entities.length
      ? await this.db
          .select({
            quotationId: purchaseQuotationItems.quotationId,
            itemCount: sql<number>`count(*)`.mapWith(Number),
          })
          .from(purchaseQuotationItems)
          .where(
            inArray(
              purchaseQuotationItems.quotationId,
              entities.map((entity) => entity.id),
            ),
          )
          .groupBy(purchaseQuotationItems.quotationId)
      : [];
    const itemCountByQuotationId = new Map(
      itemCountRows.map((row) => [row.quotationId, row.itemCount]),
    );

    const entitiesWithItemCount = entities.map((entity) => ({
      ...entity,
      itemCount: itemCountByQuotationId.get(entity.id) ?? 0,
    }));

    return new OffsetPaginatedDto(
      plainToInstance(PageQuotationResDto, entitiesWithItemCount, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, query),
    );
  }

  async getQuotation(quotationId: string): Promise<QuotationResDto> {
    const quotation = await this.db.query.purchaseQuotations.findFirst({
      where: { id: quotationId },
      with: {
        senderBy: true,
        approverBy: true,
        cancellerBy: true,
        creatorBy: true,
      },
    });

    if (!quotation) {
      throw new AppException(ErrorCode.E117, HttpStatus.NOT_FOUND);
    }

    return plainToInstance(QuotationResDto, quotation, {
      excludeExtraneousValues: true,
    });
  }

  async getQuotationComparison(
    quotationId: string,
  ): Promise<QuotationItemResDto[]> {
    const quotation = await this.db.query.purchaseQuotations.findFirst({
      where: { id: quotationId },
      with: {
        items: {
          with: {
            item: { with: { unit: true, imageFile: true } },
            suppliers: {
              with: {
                supplier: true,
                files: { with: { file: true } },
              },
            },
          },
        },
      },
    });

    if (!quotation) {
      throw new AppException(ErrorCode.E117, HttpStatus.NOT_FOUND);
    }

    const quotationItems = quotation.items;
    if (!quotationItems.length) {
      return [];
    }

    // 1. Lấy phân bổ ĐXMH nguồn theo từng dòng vật tư
    const quotationItemIds = quotationItems.map((item) => item.id);
    const allocationsByItemId =
      await this.getAllocationsByQuotationItemIds(quotationItemIds);

    // 2. Tra cứu giá + ngày mua gần nhất của từng cặp (vật tư, NCC)
    const lastPurchaseMap = await this.getLastPurchaseMap(quotationItems);

    // 3. Ghép dữ liệu cho bảng so sánh báo giá
    const comparisonItems = quotationItems.map((item) => {
      const allocations = allocationsByItemId.get(item.id) ?? [];
      const quantity = allocations.reduce((sum, a) => sum + a.quantity, 0);

      const suppliers = item.suppliers.map((s) => ({
        ...s,
        files: s.files?.map((f) => f.file) ?? [],
        lastPurchase:
          lastPurchaseMap.get(`${item.item.id}:${s.supplierId}`) ?? null,
      }));

      return {
        ...item,
        imageFile: item.item?.imageFile,
        quantity,
        allocations,
        suppliers,
      };
    });

    return plainToInstance(QuotationItemResDto, comparisonItems, {
      excludeExtraneousValues: true,
    });
  }

  /** Giá mua gần nhất của từng vật tư với từng NCC từng bán nó (mỗi cặp một dòng, mới nhất trước) —
   * để màn khai báo NCC hiện giá tham khảo kể cả khi NCC đang chọn chưa từng bán vật tư đó. */
  async getLastPurchases(
    query: GetQuotationLastPurchasesReq,
  ): Promise<QuotationLastPurchaseResDto[]> {
    const lastPurchases = await lastPurchaseQuery(this.db, query.itemIds);
    if (!lastPurchases.length) {
      return [];
    }

    const purchasedSuppliers = await this.db
      .select()
      .from(suppliers)
      .where(
        inArray(suppliers.id, [
          ...new Set(lastPurchases.map((purchase) => purchase.supplierId)),
        ]),
      );
    const supplierById = new Map(
      purchasedSuppliers.map((supplier) => [supplier.id, supplier]),
    );

    return plainToInstance(
      QuotationLastPurchaseResDto,
      lastPurchases
        .map((purchase) => ({
          ...purchase,
          supplier: supplierById.get(purchase.supplierId),
        }))
        .sort((a, b) => b.orderDate.getTime() - a.orderDate.getTime()),
      { excludeExtraneousValues: true },
    );
  }

  private async getLastPurchaseMap(
    quotationItems: Array<{
      item: { id: string };
      suppliers: Array<{ supplierId: string }>;
    }>,
  ): Promise<
    Map<string, { unitPrice: number; orderDate: Date; currency: Currency }>
  > {
    const supplyItemIds = [
      ...new Set(quotationItems.map((item) => item.item.id)),
    ];
    const supplierIds = [
      ...new Set(
        quotationItems.flatMap((item) =>
          item.suppliers.map((s) => s.supplierId),
        ),
      ),
    ];

    if (!supplyItemIds.length || !supplierIds.length) {
      return new Map();
    }

    const rows = await lastPurchaseQuery(this.db, supplyItemIds, supplierIds);

    return new Map(
      rows.map((r) => [
        `${r.itemId}:${r.supplierId}`,
        {
          unitPrice: r.unitPrice!,
          orderDate: r.orderDate,
          currency: r.currency,
        },
      ]),
    );
  }

  private async getAllocationsByQuotationItemIds(quotationItemIds: string[]) {
    const allocationsByItemId = new Map<string, QuotationAllocationDetail[]>();

    if (!quotationItemIds.length) {
      return allocationsByItemId;
    }

    const rows = await this.db
      .select({
        ...getTableColumns(purchaseQuotationItemAllocations),
        purchaseRequest: getTableColumns(purchaseRequests),
        purchaseRequestItem: getTableColumns(purchaseRequestItems),
      })
      .from(purchaseQuotationItemAllocations)
      .innerJoin(
        purchaseRequestItems,
        eq(
          purchaseRequestItems.id,
          purchaseQuotationItemAllocations.purchaseRequestItemId,
        ),
      )
      .innerJoin(
        purchaseRequests,
        eq(purchaseRequests.id, purchaseRequestItems.purchaseRequestId),
      )
      .where(
        inArray(
          purchaseQuotationItemAllocations.quotationItemId,
          quotationItemIds,
        ),
      );

    for (const row of rows) {
      const list = allocationsByItemId.get(row.quotationItemId);
      if (list) {
        list.push(row);
      } else {
        allocationsByItemId.set(row.quotationItemId, [row]);
      }
    }

    return allocationsByItemId;
  }

  async createQuotation(
    body: CreateQuotationReq,
    userId: string,
  ): Promise<void> {
    const { items: itemsReq, exchangeRate, ...quotationFields } = body;
    const quotationItems = await this.prepareQuotationItems(itemsReq);
    const usdExchangeRate = this.resolveExchangeRate(
      quotationItems,
      exchangeRate,
    );

    // Link files BEFORE the transaction — `linkFiles` uses `this.db` (not `tx`),
    // running it inside the transaction deadlocks when the pool is exhausted.
    await this.linkQuotationSupplierFiles(quotationItems);

    await this.db.transaction(async (tx) => {
      const code = await generateDocumentCode(
        tx,
        DocumentType.PURCHASE_QUOTATION,
      );
      const [quotation] = await tx
        .insert(purchaseQuotations)
        .values({
          ...quotationFields,
          exchangeRate: usdExchangeRate,
          code,
          createdBy: userId,
        })
        .returning({ id: purchaseQuotations.id });

      await this.createQuotationItems(tx, quotation.id, quotationItems);
    });
  }

  async updateQuotation(
    quotationId: string,
    body: UpdateQuotationReq,
  ): Promise<void> {
    await this.ensureQuotationStatus(quotationId, EDITABLE_STATUSES);

    const { items: itemsReq, exchangeRate, ...quotationFields } = body;
    const quotationItems = await this.prepareQuotationItems(itemsReq);
    const usdExchangeRate = this.resolveExchangeRate(
      quotationItems,
      exchangeRate,
    );

    await this.linkQuotationSupplierFiles(quotationItems);

    await this.db.transaction(async (tx) => {
      // Khoá dòng RFQ rồi đọc lại trạng thái: gửi duyệt hoặc duyệt chen vào giữa lần kiểm tra
      // ngoài transaction và lần ghi này thì không bị ghi đè.
      const [lockedQuotation] = await tx
        .select({ status: purchaseQuotations.status })
        .from(purchaseQuotations)
        .where(eq(purchaseQuotations.id, quotationId))
        .for('update');
      if (
        !lockedQuotation ||
        !EDITABLE_STATUSES.includes(lockedQuotation.status)
      ) {
        throw new AppException(ErrorCode.E118, HttpStatus.CONFLICT);
      }

      await tx
        .delete(purchaseQuotationItems)
        .where(eq(purchaseQuotationItems.quotationId, quotationId));

      await this.createQuotationItems(tx, quotationId, quotationItems);

      await tx
        .update(purchaseQuotations)
        .set({ ...quotationFields, exchangeRate: usdExchangeRate })
        .where(eq(purchaseQuotations.id, quotationId));

      if (lockedQuotation.status === PurchaseQuotationStatus.REJECTED) {
        await tx
          .update(purchaseQuotations)
          .set({ status: PurchaseQuotationStatus.DRAFT })
          .where(eq(purchaseQuotations.id, quotationId));
      }
    });
  }

  async deleteQuotation(quotationId: string): Promise<void> {
    await this.ensureQuotationStatus(
      quotationId,
      PurchaseQuotationStatus.DRAFT,
    );

    await this.db
      .delete(purchaseQuotations)
      .where(eq(purchaseQuotations.id, quotationId));
  }

  async sendQuotation(quotationId: string, userId: string): Promise<void> {
    await this.ensureQuotationStatus(quotationId, EDITABLE_STATUSES);
    await this.ensureRequestItemsPurchasable(quotationId);

    // LEFT JOIN để dòng vật tư chưa NCC nào chào giá vẫn còn trong kết quả — INNER JOIN nuốt mất
    // dòng đó, không còn gì để ném E130. `count(cột)` bỏ qua NULL, nên `pricedSupplierCount` nhỏ
    // hơn `supplierCount` nghĩa là có NCC chào giá nhưng thiếu đơn giá.
    const itemQuoteCounts = await this.db
      .select({
        supplierCount: count(purchaseQuotationItemSuppliers.id),
        pricedSupplierCount: count(purchaseQuotationItemSuppliers.unitPrice),
      })
      .from(purchaseQuotationItems)
      .leftJoin(
        purchaseQuotationItemSuppliers,
        eq(
          purchaseQuotationItemSuppliers.quotationItemId,
          purchaseQuotationItems.id,
        ),
      )
      .where(eq(purchaseQuotationItems.quotationId, quotationId))
      .groupBy(purchaseQuotationItems.id);

    if (!itemQuoteCounts.length) {
      throw new AppException(ErrorCode.E131, HttpStatus.BAD_REQUEST);
    }

    for (const itemQuoteCount of itemQuoteCounts) {
      if (!itemQuoteCount.supplierCount) {
        throw new AppException(ErrorCode.E130, HttpStatus.BAD_REQUEST);
      }
      if (itemQuoteCount.pricedSupplierCount < itemQuoteCount.supplierCount) {
        throw new AppException(ErrorCode.E120, HttpStatus.BAD_REQUEST);
      }
    }

    const sentQuotations = await this.db
      .update(purchaseQuotations)
      .set({
        status: PurchaseQuotationStatus.PENDING_APPROVAL,
        sentBy: userId,
        sentAt: new Date(),
        cancelledBy: null,
        cancelledAt: null,
        cancellationReason: null,
      })
      .where(
        and(
          eq(purchaseQuotations.id, quotationId),
          inArray(purchaseQuotations.status, EDITABLE_STATUSES),
        ),
      )
      .returning({ id: purchaseQuotations.id });
    if (!sentQuotations.length) {
      throw new AppException(ErrorCode.E118, HttpStatus.CONFLICT);
    }
  }

  async approveQuotation(
    quotationId: string,
    body: ApproveQuotationReq,
    userId: string,
  ): Promise<void> {
    await this.ensureQuotationStatus(
      quotationId,
      PurchaseQuotationStatus.PENDING_APPROVAL,
    );
    await this.ensureRequestItemsPurchasable(quotationId);

    // Tách 2 join phẳng riêng cho `allocations` và `suppliers` (cả hai 1-nhiều với
    // purchaseQuotationItems) rồi gộp lại bằng tay — join gộp chung 1 câu sẽ nhân tích Descartes,
    // ra sai số dòng cho cả hai mảng.
    const [existingQuotationItems, itemAllocations, itemSuppliers] =
      await Promise.all([
        this.db
          .select({ id: purchaseQuotationItems.id })
          .from(purchaseQuotationItems)
          .where(eq(purchaseQuotationItems.quotationId, quotationId)),
        this.db
          .select({
            quotationItemId: purchaseQuotationItemAllocations.quotationItemId,
            purchaseRequestItemId:
              purchaseQuotationItemAllocations.purchaseRequestItemId,
            quantity: purchaseQuotationItemAllocations.quantity,
            quantityAdjustmentReason:
              purchaseQuotationItemAllocations.quantityAdjustmentReason,
          })
          .from(purchaseQuotationItemAllocations)
          .innerJoin(
            purchaseQuotationItems,
            eq(
              purchaseQuotationItems.id,
              purchaseQuotationItemAllocations.quotationItemId,
            ),
          )
          .where(eq(purchaseQuotationItems.quotationId, quotationId)),
        this.db
          .select({
            quotationItemId: purchaseQuotationItemSuppliers.quotationItemId,
            id: purchaseQuotationItemSuppliers.id,
            supplierId: purchaseQuotationItemSuppliers.supplierId,
            unitPrice: purchaseQuotationItemSuppliers.unitPrice,
            currency: purchaseQuotationItemSuppliers.currency,
            quotationUnit: purchaseQuotationItemSuppliers.quotationUnit,
            quotationQuantity: purchaseQuotationItemSuppliers.quotationQuantity,
            leadTimeDays: purchaseQuotationItemSuppliers.leadTimeDays,
          })
          .from(purchaseQuotationItemSuppliers)
          .innerJoin(
            purchaseQuotationItems,
            eq(
              purchaseQuotationItems.id,
              purchaseQuotationItemSuppliers.quotationItemId,
            ),
          )
          .where(eq(purchaseQuotationItems.quotationId, quotationId)),
      ]);

    const itemsById = new Map(
      existingQuotationItems.map((quotationItem) => [
        quotationItem.id,
        {
          id: quotationItem.id,
          allocations: [] as typeof itemAllocations,
          suppliers: [] as typeof itemSuppliers,
        },
      ]),
    );
    for (const allocation of itemAllocations) {
      itemsById.get(allocation.quotationItemId)?.allocations.push(allocation);
    }
    for (const supplier of itemSuppliers) {
      itemsById.get(supplier.quotationItemId)?.suppliers.push(supplier);
    }

    const items = [...itemsById.values()];

    this.validateSelectedSuppliers(items, body.selectedSuppliers);

    const supplierRowById = new Map(
      itemSuppliers.map((supplier) => [supplier.id, supplier]),
    );

    const pendingOrderByKey = new Map<string, PendingPurchaseOrder>();
    for (const item of items) {
      const selection = body.selectedSuppliers.find(
        (s) => s.quotationItemId === item.id,
      )!;
      const selectedSupplierRow = supplierRowById.get(
        selection.quotationItemSupplierId,
      )!;
      const { supplierId, currency } = selectedSupplierRow;
      const orderKey = `${supplierId}:${currency}`;
      const pendingOrder = pendingOrderByKey.get(orderKey) ?? {
        supplierId,
        currency,
        lines: [],
      };
      const quotationQuantityByAllocation = this.splitQuotationQuantity(
        selectedSupplierRow.quotationQuantity,
        item.allocations.map((allocation) => allocation.quantity),
      );
      item.allocations.forEach((allocation, allocationIndex) => {
        pendingOrder.lines.push({
          purchaseRequestItemId: allocation.purchaseRequestItemId,
          quotationItemSupplierId: selectedSupplierRow.id,
          quantity: allocation.quantity,
          unitPrice: selectedSupplierRow.unitPrice,
          quotationUnit: selectedSupplierRow.quotationUnit,
          quotationQuantity: quotationQuantityByAllocation[allocationIndex],
          leadTimeDays: selectedSupplierRow.leadTimeDays,
          quantityAdjustmentReason: allocation.quantityAdjustmentReason,
        });
      });
      pendingOrderByKey.set(orderKey, pendingOrder);
    }

    const selectedSupplierRowIds = body.selectedSuppliers.map(
      (s) => s.quotationItemSupplierId,
    );

    await this.db.transaction(async (tx) => {
      // Điều kiện trạng thái nằm trong chính câu UPDATE: hai lần duyệt đồng thời cùng qua bước kiểm
      // phía trên, chỉ lần đầu khớp được dòng, lần sau ném E118 và rollback — không sinh trùng đơn mua.
      const approvedQuotations = await tx
        .update(purchaseQuotations)
        .set({
          status: PurchaseQuotationStatus.APPROVED,
          approvedBy: userId,
          approvedAt: new Date(),
        })
        .where(
          and(
            eq(purchaseQuotations.id, quotationId),
            eq(
              purchaseQuotations.status,
              PurchaseQuotationStatus.PENDING_APPROVAL,
            ),
          ),
        )
        .returning({ exchangeRate: purchaseQuotations.exchangeRate });
      if (!approvedQuotations.length) {
        throw new AppException(ErrorCode.E118, HttpStatus.CONFLICT);
      }

      await tx
        .update(purchaseQuotationItemSuppliers)
        .set({ selectedBy: userId, selectedAt: new Date() })
        .where(
          inArray(purchaseQuotationItemSuppliers.id, selectedSupplierRowIds),
        );

      await this.purchaseOrdersService.createPendingOrdersFromQuotation(tx, {
        quotationId,
        createdBy: userId,
        exchangeRate: approvedQuotations[0].exchangeRate,
        pendingOrders: [...pendingOrderByKey.values()],
      });
    });
  }

  /** `REJECTED` không còn là trạng thái cuối: gửi duyệt lại thẳng (`sendQuotation`) hoặc sửa
   * (`updateQuotation`) để tự về `DRAFT`. Lý do từ chối giữ lại đến lần gửi duyệt kế tiếp. */
  async rejectQuotation(
    quotationId: string,
    body: RejectQuotationReq,
    userId: string,
  ): Promise<void> {
    await this.ensureQuotationStatus(
      quotationId,
      PurchaseQuotationStatus.PENDING_APPROVAL,
    );

    // Trạng thái nằm trong câu UPDATE: duyệt hoặc từ chối đồng thời chỉ một lượt thắng, lượt kia `E118`.
    const rejected = await this.db
      .update(purchaseQuotations)
      .set({
        status: PurchaseQuotationStatus.REJECTED,
        cancelledBy: userId,
        cancelledAt: new Date(),
        cancellationReason: body.reason,
      })
      .where(
        and(
          eq(purchaseQuotations.id, quotationId),
          eq(
            purchaseQuotations.status,
            PurchaseQuotationStatus.PENDING_APPROVAL,
          ),
        ),
      )
      .returning({ id: purchaseQuotations.id });
    if (!rejected.length) {
      throw new AppException(ErrorCode.E118, HttpStatus.CONFLICT);
    }
  }

  /** Huỷ RFQ đã duyệt (APPROVED → CANCELLED, terminal): xoá PO chờ xác nhận đã sinh và nhả số lượng
   * đã báo giá cho đề xuất mua. Chặn nếu đã có PO được đặt hàng — cùng điều kiện với `recall`. */
  async cancelQuotation(
    quotationId: string,
    body: CancelQuotationReq,
    userId: string,
  ): Promise<void> {
    await this.ensureQuotationStatus(
      quotationId,
      PurchaseQuotationStatus.APPROVED,
    );

    const hasOrderedOrders =
      await this.purchaseOrdersService.hasOrderedOrdersForQuotation(
        quotationId,
      );
    if (hasOrderedOrders) {
      throw new AppException(ErrorCode.E133, HttpStatus.CONFLICT);
    }

    await this.db.transaction(async (tx) => {
      await this.purchaseOrdersService.deletePendingOrdersByQuotation(
        tx,
        quotationId,
      );
      // `E118` làm rollback cả việc xoá PO chờ xác nhận ở trên khi RFQ đã đổi trạng thái xen giữa.
      const cancelled = await tx
        .update(purchaseQuotations)
        .set({
          status: PurchaseQuotationStatus.CANCELLED,
          cancelledBy: userId,
          cancelledAt: new Date(),
          cancellationReason: body.reason,
        })
        .where(
          and(
            eq(purchaseQuotations.id, quotationId),
            eq(purchaseQuotations.status, PurchaseQuotationStatus.APPROVED),
          ),
        )
        .returning({ id: purchaseQuotations.id });
      if (!cancelled.length) {
        throw new AppException(ErrorCode.E118, HttpStatus.CONFLICT);
      }
    });
  }

  private async createQuotationItems(
    tx: DbTransaction,
    quotationId: string,
    itemsReq: CreateQuotationItemReq[],
  ): Promise<void> {
    if (!itemsReq.length) return;

    const itemRows = itemsReq.map((item) => ({
      id: crypto.randomUUID(),
      quotationId,
      itemId: item.itemId,
    }));
    await tx.insert(purchaseQuotationItems).values(itemRows);

    await tx.insert(purchaseQuotationItemAllocations).values(
      itemsReq.flatMap((item, index) =>
        item.allocations.map((allocation) => ({
          ...allocation,
          quotationItemId: itemRows[index].id,
        })),
      ),
    );

    const supplierRows = itemsReq.flatMap((item, index) =>
      item.suppliers.map((supplier) => ({
        ...supplier,
        unitPrice:
          supplier.unitPrice == null
            ? supplier.unitPrice
            : roundDecimal(
                supplier.unitPrice,
                moneyDecimals(supplier.currency ?? Currency.VND),
              ),
        quotationItemId: itemRows[index].id,
      })),
    );

    if (supplierRows.length) {
      const supplierRowsWithIds = supplierRows.map((row) => ({
        ...row,
        id: crypto.randomUUID(),
      }));
      await tx
        .insert(purchaseQuotationItemSuppliers)
        .values(supplierRowsWithIds);

      // Link + insert tệp đính kèm NCC
      const allFileIds = itemsReq.flatMap((item) =>
        item.suppliers.flatMap((s) => s.fileIds ?? []),
      );
      if (allFileIds.length) {
        // linkFiles already called before the transaction (see createQuotation/updateQuotation)
        // Map supplier row id → its fileIds
        let supplierIdx = 0;
        const fileRows: { quotationItemSupplierId: string; fileId: string }[] =
          [];
        for (const item of itemsReq) {
          for (const supplier of item.suppliers) {
            const supplierId = supplierRowsWithIds[supplierIdx].id;
            for (const fileId of supplier.fileIds ?? []) {
              fileRows.push({ quotationItemSupplierId: supplierId, fileId });
            }
            supplierIdx++;
          }
        }
        if (fileRows.length) {
          await tx.insert(purchaseQuotationItemSupplierFiles).values(fileRows);
        }
      }
    }
  }

  private validateSelectedSuppliers(
    items: { id: string; suppliers: { id: string }[] }[],
    selectedSuppliers: ApproveQuotationSelectedSupplierReq[],
  ): void {
    if (selectedSuppliers.length !== items.length) {
      throw new AppException(ErrorCode.E132, HttpStatus.CONFLICT);
    }

    const supplierIdsByItemId = new Map(
      items.map((item) => [item.id, new Set(item.suppliers.map((s) => s.id))]),
    );

    const seenItemIds = new Set<string>();
    for (const selection of selectedSuppliers) {
      if (seenItemIds.has(selection.quotationItemId)) {
        throw new AppException(ErrorCode.E132, HttpStatus.CONFLICT);
      }
      seenItemIds.add(selection.quotationItemId);

      const validSupplierRowIds = supplierIdsByItemId.get(
        selection.quotationItemId,
      );
      if (!validSupplierRowIds?.has(selection.quotationItemSupplierId)) {
        throw new AppException(ErrorCode.E132, HttpStatus.CONFLICT);
      }
    }
  }

  /** Gộp payload theo `itemId` rồi validate mảng đã gộp — dùng chung cho `createQuotation`/
   * `updateQuotation`, cả hai đều cần đúng 3 bước này theo đúng thứ tự trước khi ghi. */
  private async prepareQuotationItems(
    itemsReq: CreateQuotationItemReq[],
  ): Promise<CreateQuotationItemReq[]> {
    const quotationItems = this.mergeItemsByItemId(itemsReq);

    this.validateQuotationUnits(quotationItems);
    await this.ensureSuppliersExist(
      quotationItems.flatMap((item) => item.suppliers.map((s) => s.supplierId)),
    );
    await this.validateAllocations(quotationItems);

    return quotationItems;
  }

  /** Tỷ giá chỉ lưu khi phiếu có giá USD, và khi đó bắt buộc phải có (`E357`). */
  private resolveExchangeRate(
    quotationItems: CreateQuotationItemReq[],
    exchangeRate: number | undefined,
  ): number | null {
    const hasUsdPrice = quotationItems
      .flatMap((item) => item.suppliers)
      .some((supplier) => supplier.currency === Currency.USD);
    if (!hasUsdPrice) {
      return null;
    }
    if (exchangeRate === undefined) {
      throw new AppException(ErrorCode.E357, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    return exchangeRate;
  }

  /** ĐVBG và SL báo giá đi cùng nhau (cùng có, SL > 0, hoặc cùng trống) — khớp CHECK
   * `chk_purchase_quotation_item_suppliers_quotation_unit`; kiểm ở đây để trả 422 thay vì 500. */
  private validateQuotationUnits(
    quotationItems: CreateQuotationItemReq[],
  ): void {
    const hasInvalidPair = quotationItems
      .flatMap((item) => item.suppliers)
      .some(
        ({ quotationUnit, quotationQuantity }) =>
          (quotationUnit == null) !== (quotationQuantity == null) ||
          (quotationQuantity != null && quotationQuantity <= 0),
      );

    if (hasInvalidPair) {
      throw new AppException(ErrorCode.E314, HttpStatus.UNPROCESSABLE_ENTITY);
    }
  }

  /** Stamp `linkedAt` on supplier attachment files before opening the main transaction.
   *  Runs outside `tx` on purpose — `FilesService.linkFiles` uses `this.db` (the pool),
   *  calling it inside a transaction deadlocks when every pool connection is reserved. */
  private async linkQuotationSupplierFiles(
    itemsReq: CreateQuotationItemReq[],
  ): Promise<void> {
    const allFileIds = itemsReq.flatMap((item) =>
      item.suppliers.flatMap((s) => s.fileIds ?? []),
    );
    if (allFileIds.length) {
      await this.filesService.linkFiles(allFileIds);
    }
  }

  private async ensureSuppliersExist(supplierIds: string[]): Promise<void> {
    const uniqueIds = [...new Set(supplierIds)];

    const [{ total }] = await this.db
      .select({ total: count() })
      .from(suppliers)
      .where(
        and(inArray(suppliers.id, uniqueIds), isNull(suppliers.deletedAt)),
      );

    if (total !== uniqueIds.length) {
      throw new AppException(ErrorCode.E019, HttpStatus.NOT_FOUND);
    }
  }

  /** Gộp các dòng payload cùng `itemId` thành một dòng vật tư — nối `allocations`, union NCC qua
   * `mergeAndValidateSuppliers` (có thể ném E129). DB vẫn giữ
   * `uq_purchase_quotation_items_quotation_item` làm chốt chặn cuối, không còn là cơ chế chính
   * (`docs/CODEMAPS/purchasing.md`). */
  private mergeItemsByItemId(
    itemsReq: CreateQuotationItemReq[],
  ): CreateQuotationItemReq[] {
    const mergedByItemId = new Map<string, CreateQuotationItemReq>();

    for (const item of itemsReq) {
      const merged = mergedByItemId.get(item.itemId);
      mergedByItemId.set(item.itemId, {
        ...item,
        allocations: [...(merged?.allocations ?? []), ...item.allocations],
        suppliers: this.mergeAndValidateSuppliers(
          merged?.suppliers ?? [],
          item.suppliers,
        ),
      });
    }

    return [...mergedByItemId.values()];
  }

  /** Cùng `supplierId` mà `unitPrice`/`currency`/ĐVBG/SL báo giá/`leadTimeDays`/`note` khác nhau là xung đột thật, ném E129
   * — không tự chọn hộ giá nào. Trùng khít thì giữ lần xuất hiện đầu. */
  private mergeAndValidateSuppliers(
    base: CreateQuotationItemSupplierReq[],
    incoming: CreateQuotationItemSupplierReq[],
  ): CreateQuotationItemSupplierReq[] {
    const bySupplierId = new Map(base.map((s) => [s.supplierId, s]));

    for (const supplier of incoming) {
      const existing = bySupplierId.get(supplier.supplierId);
      if (!existing) {
        bySupplierId.set(supplier.supplierId, supplier);
        continue;
      }
      if (
        existing.unitPrice !== supplier.unitPrice ||
        existing.currency !== supplier.currency ||
        existing.quotationUnit !== supplier.quotationUnit ||
        existing.quotationQuantity !== supplier.quotationQuantity ||
        existing.leadTimeDays !== supplier.leadTimeDays ||
        existing.note !== supplier.note
      ) {
        throw new AppException(ErrorCode.E129, HttpStatus.CONFLICT);
      }
    }

    return [...bySupplierId.values()];
  }

  /** Mỗi vật tư phải có ≥1 phân bổ (E150); không dòng ĐXMH nào lặp trong toàn payload kể cả khác vật
   * tư (E128 — lặp sẽ nhân đôi quotedQuantity ở sổ cái); mọi dòng ĐXMH phải thuộc phiếu APPROVED và
   * chưa hủy tay (E125), đúng vật tư của dòng báo giá chứa nó (E149). SL phân bổ chỉ cần > 0,
   * không giới hạn trên so với SL đề xuất mua. */
  private async validateAllocations(
    itemsReq: CreateQuotationItemReq[],
  ): Promise<void> {
    if (itemsReq.some((item) => !item.allocations.length)) {
      throw new AppException(ErrorCode.E150, HttpStatus.BAD_REQUEST);
    }

    const allRequestItemIds = itemsReq.flatMap((item) =>
      item.allocations.map((allocation) => allocation.purchaseRequestItemId),
    );
    const uniqueRequestItemIds = [...new Set(allRequestItemIds)];
    if (uniqueRequestItemIds.length !== allRequestItemIds.length) {
      throw new AppException(ErrorCode.E128, HttpStatus.CONFLICT);
    }

    const requestItemRows = await this.db
      .select({
        id: purchaseRequestItems.id,
        itemId: purchaseRequestItems.itemId,
        quantity: purchaseRequestItems.quantity,
      })
      .from(purchaseRequestItems)
      .innerJoin(
        purchaseRequests,
        eq(purchaseRequests.id, purchaseRequestItems.purchaseRequestId),
      )
      .where(
        and(
          inArray(purchaseRequestItems.id, uniqueRequestItemIds),
          eq(purchaseRequests.status, PurchaseRequestStatus.APPROVED),
          // ĐXMH đã lưu trữ chỉ xem: dòng đã Hoàn thành không bị đánh "Không mua" nên phải chặn ở đây.
          isNull(purchaseRequests.archivedAt),
          isNull(purchaseRequestItems.cancelledAt),
        ),
      );

    if (requestItemRows.length !== uniqueRequestItemIds.length) {
      throw new AppException(ErrorCode.E125, HttpStatus.CONFLICT);
    }

    const requestItemMap = new Map(requestItemRows.map((row) => [row.id, row]));
    const hasItemMismatch = itemsReq.some((item) =>
      item.allocations.some(
        (allocation) =>
          requestItemMap.get(allocation.purchaseRequestItemId)?.itemId !==
          item.itemId,
      ),
    );
    if (hasItemMismatch) {
      throw new AppException(ErrorCode.E149, HttpStatus.CONFLICT);
    }

    // SL phân bổ chỉ cần > 0 — không giới hạn trên, cho phép vượt SL đề xuất.
    const hasInvalidQuantity = itemsReq.some((item) =>
      item.allocations.some((allocation) => allocation.quantity <= 0),
    );
    if (hasInvalidQuantity) {
      throw new AppException(ErrorCode.E265, HttpStatus.BAD_REQUEST);
    }
  }

  /** Dòng ĐXMH bị đánh dấu "không mua" sau khi RFQ đã lập (hoặc RFQ được mở lại sau khi huỷ PO)
   * không được đi tiếp — duyệt sẽ sinh PO cho dòng đó. */
  private async ensureRequestItemsPurchasable(
    quotationId: string,
  ): Promise<void> {
    const [notPurchasableLine] = await this.db
      .select({ id: purchaseRequestItems.id })
      .from(purchaseQuotationItemAllocations)
      .innerJoin(
        purchaseQuotationItems,
        eq(
          purchaseQuotationItems.id,
          purchaseQuotationItemAllocations.quotationItemId,
        ),
      )
      .innerJoin(
        purchaseRequestItems,
        eq(
          purchaseRequestItems.id,
          purchaseQuotationItemAllocations.purchaseRequestItemId,
        ),
      )
      .where(
        and(
          eq(purchaseQuotationItems.quotationId, quotationId),
          isNotNull(purchaseRequestItems.cancelledAt),
        ),
      )
      .limit(1);

    if (notPurchasableLine) {
      throw new AppException(ErrorCode.E125, HttpStatus.CONFLICT);
    }
  }

  private async ensureQuotationStatus(
    quotationId: string,
    expected: PurchaseQuotationStatus | readonly PurchaseQuotationStatus[],
  ): Promise<void> {
    const quotation = await this.db.query.purchaseQuotations.findFirst({
      columns: { id: true, status: true },
      where: { id: quotationId },
    });

    if (!quotation) {
      throw new AppException(ErrorCode.E117, HttpStatus.NOT_FOUND);
    }

    const allowedStatuses = Array.isArray(expected) ? expected : [expected];
    if (!allowedStatuses.includes(quotation.status)) {
      throw new AppException(ErrorCode.E118, HttpStatus.CONFLICT);
    }
  }

  /** Chia SL báo giá của NCC cho các phân bổ theo tỉ lệ SL đặt của từng phân bổ, làm tròn 3 số;
   * phân bổ cuối nhận phần dư để tổng đúng bằng SL báo giá. Không có SL báo giá thì mọi phần null. */
  private splitQuotationQuantity(
    quotationQuantity: number | null,
    allocationQuantities: number[],
  ): (number | null)[] {
    if (quotationQuantity === null) {
      return allocationQuantities.map(() => null);
    }

    const totalQuantity = allocationQuantities.reduce(
      (sum, quantity) => sum + quantity,
      0,
    );
    let assignedQuantity = 0;

    return allocationQuantities.map((quantity, index) => {
      const isLast = index === allocationQuantities.length - 1;
      const share = isLast
        ? quotationQuantity - assignedQuantity
        : roundDecimal((quotationQuantity * quantity) / totalQuantity);
      assignedQuantity += share;
      return roundDecimal(share);
    });
  }
}
