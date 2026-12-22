import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, eq, gte, inArray, lt, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import {
  exclusiveEndOfDay,
  startOfVnDay,
  vnDateOf,
  vnZone,
} from '../../common/utils/time.js';
import { roundDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  InventoryDocumentStatus,
  InventoryIssueType,
  InventoryRequisitionSelect,
  InventoryRequisitionStatus,
  InventoryRequisitionType,
  inventoryIssueItems,
  inventoryIssues,
  inventoryRequisitionItems,
  inventoryRequisitions,
  ItemType,
  orders,
  productionJobs,
  ProductionJobStatus,
  productionOrders,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { getInventoryBalancesForUpdate } from '../inventory/item-stock.query.js';
import type { CreateInventoryRequisitionItemReq } from './schemas/create-inventory-requisition-item.req.schema.js';
import type { CreateInventoryRequisitionReq } from './schemas/create-inventory-requisition.req.schema.js';
import type { GetInventoryRequisitionsReq } from './schemas/get-inventory-requisitions.req.schema.js';
import type { RejectInventoryRequisitionReq } from './schemas/reject-inventory-requisition.req.schema.js';
import type { UpdateInventoryRequisitionReq } from './schemas/update-inventory-requisition.req.schema.js';
import { InventoryRequisitionLinesService } from './inventory-requisition-lines.service.js';
import {
  getAwaitingIssueQuantities,
  getIssuedQuantities,
  getReservedQuantities,
} from './inventory-requisitions.query.js';
import { z } from 'zod';
import {
  inventoryRequisitionResSchema,
  type InventoryRequisitionRes,
} from './schemas/inventory-requisition.res.schema.js';
import {
  pageInventoryRequisitionResSchema,
  type PageInventoryRequisitionRes,
} from './schemas/page-inventory-requisition.res.schema.js';

/**
 * Phiếu lãnh vật tư — chứng từ duy nhất đưa SUPPLY ra khỏi kho cho sản xuất. Phần đọc (tab chi tiết
 * + popup chọn vật tư) nằm ở `InventoryRequisitionLinesService`.
 *
 * See `docs/CODEMAPS/inventory.md`, mục "State flows" (Requisition).
 */
@Injectable()
export class InventoryRequisitionsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly requisitionLinesService: InventoryRequisitionLinesService,
  ) {}

  async getInventoryRequisitions(
    query: GetInventoryRequisitionsReq,
  ): Promise<OffsetPaginatedDto<PageInventoryRequisitionRes>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;

    const filtersOf = (table: typeof inventoryRequisitions) =>
      and(
        keyword
          ? or(
              unaccentILike(table.code, keyword),
              unaccentILike(table.reason, keyword),
              inArray(
                table.productionOrderId,
                this.db
                  .select({ id: productionOrders.id })
                  .from(productionOrders)
                  .innerJoin(orders, eq(orders.id, productionOrders.orderId))
                  .where(unaccentILike(orders.code, keyword)),
              ),
              inArray(
                table.productionJobId,
                this.db
                  .select({ id: productionJobs.id })
                  .from(productionJobs)
                  .where(unaccentILike(productionJobs.code, keyword)),
              ),
            )
          : undefined,
        query.type ? eq(table.type, query.type) : undefined,
        query.status ? eq(table.status, query.status) : undefined,
        query.createdBy ? eq(table.createdBy, query.createdBy) : undefined,
        query.productionOrderId
          ? eq(table.productionOrderId, query.productionOrderId)
          : undefined,
        query.productionJobId
          ? eq(table.productionJobId, query.productionJobId)
          : undefined,
        query.startDate
          ? gte(table.requisitionDate, startOfVnDay(query.startDate))
          : undefined,
        query.endDate
          ? lt(table.requisitionDate, exclusiveEndOfDay(query.endDate))
          : undefined,
      );

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.inventoryRequisitions.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: query.limit,
        offset: getOffset(query),
        orderBy: { createdAt: 'desc' },
        with: {
          department: true,
          productionOrder: { with: { order: true } },
          productionJob: true,
          productionJobOperation: true,
          creatorBy: true,
        },
      }),
      this.db
        .select({ total: count() })
        .from(inventoryRequisitions)
        .where(filtersOf(inventoryRequisitions)),
    ]);

    return new OffsetPaginatedDto(
      z.array(pageInventoryRequisitionResSchema).parse(entities),
      new OffsetPaginationDto(total, query),
    );
  }

  async getInventoryRequisition(
    requisitionId: string,
  ): Promise<InventoryRequisitionRes> {
    const inventoryRequisition =
      await this.db.query.inventoryRequisitions.findFirst({
        where: { id: requisitionId },
        with: {
          department: true,
          productionOrder: { with: { order: true } },
          productionJob: true,
          productionJobOperation: true,
          inventoryIssue: true,
          creatorBy: true,
          senderBy: true,
          approverBy: true,
          rejecterBy: true,
          issuerBy: true,
        },
      });

    if (!inventoryRequisition) {
      throw new AppException(ErrorCode.E223, HttpStatus.NOT_FOUND);
    }

    const requisitionLines =
      await this.requisitionLinesService.getRequisitionLines(requisitionId, {
        productionJobId: inventoryRequisition.productionJobId,
      });

    return inventoryRequisitionResSchema.parse({
      ...inventoryRequisition,
      items: requisitionLines,
    });
  }

  async createInventoryRequisition(
    body: CreateInventoryRequisitionReq,
    userId: string,
  ): Promise<void> {
    this.ensureRequisitionTypeValid(body.type, body.productionJobId);

    const { items: itemsToCreate, ...requisitionFields } = body;
    const productionJobId =
      body.type === InventoryRequisitionType.PRODUCTION
        ? (body.productionJobId ?? null)
        : null;
    const productionJobOperationId = body.productionJobOperationId ?? null;
    await this.ensureOperationInJob(this.db, {
      productionJobId,
      productionJobOperationId,
    });

    const baseUnitByItemId = await this.validateRequisitionLines(this.db, {
      type: body.type,
      productionJobId,
      itemsToValidate: itemsToCreate,
    });

    await this.db.transaction(async (tx) => {
      const year = vnZone(body.requisitionDate).getFullYear();
      const code = await generateDocumentCode(
        tx,
        DocumentType.INVENTORY_REQUISITION,
        year,
      );

      const [inventoryRequisition] = await tx
        .insert(inventoryRequisitions)
        .values({
          ...requisitionFields,
          productionJobId,
          productionJobOperationId,
          code,
          createdBy: userId,
        })
        .returning({ id: inventoryRequisitions.id });

      await this.createRequisitionItems(
        tx,
        inventoryRequisition.id,
        itemsToCreate,
        baseUnitByItemId,
      );
    });
  }

  /** Reopen `REJECTED → DRAFT` là một write nên validate + reopen + update chạy trong cùng một
   * transaction (khác `create`, validate ở ngoài): nếu validate fail sau khi đã reopen, phiếu sẽ
   * kẹt ở `DRAFT` dù update không thành công. */
  async updateInventoryRequisition(
    requisitionId: string,
    body: UpdateInventoryRequisitionReq,
  ): Promise<void> {
    const { items: itemsToReplace, ...requisitionFields } = body;

    await this.db.transaction(async (tx) => {
      const existing = await this.ensureRequisitionEditable(tx, requisitionId);

      const type = body.type ?? existing.type;
      const productionJobId =
        type === InventoryRequisitionType.PRODUCTION
          ? (body.productionJobId ?? existing.productionJobId)
          : null;
      this.ensureRequisitionTypeValid(type, productionJobId);
      // Bỏ key thì giữ công đoạn cũ; đổi Job mà giữ công đoạn cũ thì `E374`.
      const productionJobOperationId =
        body.productionJobOperationId !== undefined
          ? body.productionJobOperationId
          : productionJobId
            ? existing.productionJobOperationId
            : null;
      await this.ensureOperationInJob(tx, {
        productionJobId,
        productionJobOperationId,
      });

      const baseUnitByItemId = await this.validateRequisitionLines(tx, {
        type,
        productionJobId,
        itemsToValidate: itemsToReplace,
      });

      await tx
        .update(inventoryRequisitions)
        .set({
          ...requisitionFields,
          productionJobId,
          productionJobOperationId,
        })
        .where(eq(inventoryRequisitions.id, requisitionId));

      await this.replaceRequisitionItems(
        tx,
        requisitionId,
        itemsToReplace,
        baseUnitByItemId,
      );
    });
  }

  /** Chỉ xoá được phiếu `DRAFT` — phiếu `REJECTED` đã từng qua duyệt nên đi đường `cancel`. */
  async deleteInventoryRequisition(requisitionId: string): Promise<void> {
    const [inventoryRequisition] = await this.db
      .select({ status: inventoryRequisitions.status })
      .from(inventoryRequisitions)
      .where(eq(inventoryRequisitions.id, requisitionId))
      .limit(1);

    if (!inventoryRequisition) {
      throw new AppException(ErrorCode.E223, HttpStatus.NOT_FOUND);
    }

    if (inventoryRequisition.status !== InventoryRequisitionStatus.DRAFT) {
      throw new AppException(ErrorCode.E224, HttpStatus.CONFLICT);
    }

    // Điều kiện trạng thái nằm trong chính câu DELETE: phiếu vừa được gửi duyệt giữa hai bước thì
    // không bị xoá.
    const deletedRequisitions = await this.db
      .delete(inventoryRequisitions)
      .where(
        and(
          eq(inventoryRequisitions.id, requisitionId),
          eq(inventoryRequisitions.status, InventoryRequisitionStatus.DRAFT),
        ),
      )
      .returning({ id: inventoryRequisitions.id });
    if (!deletedRequisitions.length) {
      throw new AppException(ErrorCode.E224, HttpStatus.CONFLICT);
    }
  }

  /** `DRAFT`/`REJECTED → PENDING_APPROVAL`; phiếu `REJECTED` gửi lại được thẳng, không bắt sửa
   * dòng trước. */
  async sendInventoryRequisition(
    requisitionId: string,
    userId: string,
  ): Promise<void> {
    await this.ensureRequisitionDraftOrRejected(requisitionId);

    // Điều kiện trạng thái nằm trong chính câu UPDATE: phiếu vừa bị huỷ hay xoá giữa hai bước thì
    // không bị đẩy ngược về chờ duyệt.
    const sentRequisitions = await this.db
      .update(inventoryRequisitions)
      .set({
        status: InventoryRequisitionStatus.PENDING_APPROVAL,
        sentBy: userId,
        sentAt: new Date(),
      })
      .where(
        and(
          eq(inventoryRequisitions.id, requisitionId),
          inArray(inventoryRequisitions.status, [
            InventoryRequisitionStatus.DRAFT,
            InventoryRequisitionStatus.REJECTED,
          ]),
        ),
      )
      .returning({ id: inventoryRequisitions.id });
    if (!sentRequisitions.length) {
      throw new AppException(ErrorCode.E224, HttpStatus.CONFLICT);
    }
  }

  /** `PENDING_APPROVAL → APPROVED`, đồng thời sinh PXK `DRAFT` (`createIssueForRequisition`).
   *
   * Rules:
   * - Đây là mốc giữ chỗ thật (`HOLDING_STATUS` chỉ tính `APPROVED`), nên `validateRequisitionLines`
   *   ở đây là chốt `E231`/`E232` chính thức.
   * - Khoá `inventory_balances` của các vật tư trước khi validate (`getInventoryBalancesForUpdate`
   *   sort theo `itemId` để khỏi deadlock): thiếu thì hai phiếu duyệt đồng thời cùng vật tư đọc
   *   cùng một "Đã giữ" và cùng qua `E231`.
   * - Duyệt không ghi `inventory_balances`/`inventory_transactions`; tồn chỉ bị trừ khi kho `post`
   *   PXK (`InventoryIssuesService.postInventoryIssue`). */
  async approveInventoryRequisition(
    requisitionId: string,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const inventoryRequisition = await this.getInventoryRequisitionForUpdate(
        tx,
        requisitionId,
      );

      if (
        inventoryRequisition.status !==
        InventoryRequisitionStatus.PENDING_APPROVAL
      ) {
        throw new AppException(ErrorCode.E225, HttpStatus.CONFLICT);
      }

      const itemsToApprove = await tx.query.inventoryRequisitionItems.findMany({
        columns: { itemId: true, quantity: true, unitId: true, note: true },
        where: { requisitionId },
      });

      if (!itemsToApprove.length) {
        throw new AppException(ErrorCode.E227, HttpStatus.BAD_REQUEST);
      }

      await getInventoryBalancesForUpdate(
        tx,
        itemsToApprove.map((item) => item.itemId),
      );

      await this.ensureOperationInJob(tx, inventoryRequisition);
      await this.validateRequisitionLines(tx, {
        type: inventoryRequisition.type,
        productionJobId: inventoryRequisition.productionJobId,
        itemsToValidate: itemsToApprove,
      });

      const issueId = await this.createIssueForRequisition(
        tx,
        inventoryRequisition,
        itemsToApprove,
        userId,
      );

      await tx
        .update(inventoryRequisitions)
        .set({
          status: InventoryRequisitionStatus.APPROVED,
          approvedBy: userId,
          approvedAt: new Date(),
          inventoryIssueId: issueId,
        })
        .where(eq(inventoryRequisitions.id, requisitionId));
    });
  }

  async rejectInventoryRequisition(
    requisitionId: string,
    body: RejectInventoryRequisitionReq,
    userId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const inventoryRequisition = await this.getInventoryRequisitionForUpdate(
        tx,
        requisitionId,
      );

      if (
        inventoryRequisition.status !==
        InventoryRequisitionStatus.PENDING_APPROVAL
      ) {
        throw new AppException(ErrorCode.E225, HttpStatus.CONFLICT);
      }

      await tx
        .update(inventoryRequisitions)
        .set({
          status: InventoryRequisitionStatus.REJECTED,
          rejectedBy: userId,
          rejectedAt: new Date(),
          rejectionReason: body.reason,
        })
        .where(eq(inventoryRequisitions.id, requisitionId));
    });
  }

  /** Sinh `inventory_issues` `DRAFT` (`issueType = PRODUCTION`) + copy dòng, trong transaction của
   * `approve`. Gate IQC `E203` áp lúc kho `post` phiếu này, không phải lúc duyệt. */
  private async createIssueForRequisition(
    tx: DbTransaction,
    inventoryRequisition: InventoryRequisitionSelect,
    itemsToIssue: {
      itemId: string;
      quantity: number;
      unitId: string;
      note: string | null;
    }[],
    userId: string,
  ): Promise<string> {
    const year = vnZone(inventoryRequisition.requisitionDate).getFullYear();
    const issueCode = await generateDocumentCode(
      tx,
      DocumentType.INVENTORY_ISSUE,
      year,
    );

    const [issue] = await tx
      .insert(inventoryIssues)
      .values({
        code: issueCode,
        issueType: InventoryIssueType.PRODUCTION,
        status: InventoryDocumentStatus.DRAFT,
        issueDate: vnDateOf(inventoryRequisition.requisitionDate),
        productionOrderId: inventoryRequisition.productionOrderId,
        productionJobId: inventoryRequisition.productionJobId,
        departmentId: inventoryRequisition.departmentId,
        requestedBy: inventoryRequisition.createdBy,
        createdBy: userId,
      })
      .returning({ id: inventoryIssues.id });

    await tx.insert(inventoryIssueItems).values(
      itemsToIssue.map((item) => ({
        issueId: issue.id,
        itemId: item.itemId,
        unitId: item.unitId,
        quantity: item.quantity,
        note: item.note,
      })),
    );

    return issue.id;
  }

  /** `DRAFT`/`PENDING_APPROVAL`/`APPROVED`/`REJECTED → CANCELLED`. Từ `APPROVED` phiếu luôn có PXK
   * `DRAFT` (`inventoryIssueId`, sinh lúc `approve`); PXK đó phải huỷ theo, nếu không vẫn `post` được
   * và trừ tồn cho một phiếu lãnh đã huỷ. */
  async cancelInventoryRequisition(requisitionId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const inventoryRequisition = await this.getInventoryRequisitionForUpdate(
        tx,
        requisitionId,
      );

      if (
        inventoryRequisition.status === InventoryRequisitionStatus.ISSUED ||
        inventoryRequisition.status === InventoryRequisitionStatus.CANCELLED
      ) {
        throw new AppException(ErrorCode.E224, HttpStatus.CONFLICT);
      }

      if (inventoryRequisition.inventoryIssueId) {
        await tx
          .update(inventoryIssues)
          .set({ status: InventoryDocumentStatus.CANCELLED })
          .where(eq(inventoryIssues.id, inventoryRequisition.inventoryIssueId));
      }

      await tx
        .update(inventoryRequisitions)
        .set({ status: InventoryRequisitionStatus.CANCELLED })
        .where(eq(inventoryRequisitions.id, requisitionId));
    });
  }

  private async createRequisitionItems(
    tx: DbTransaction,
    requisitionId: string,
    itemsToCreate: CreateInventoryRequisitionItemReq[],
    baseUnitByItemId: Map<string, string>,
  ): Promise<void> {
    await tx.insert(inventoryRequisitionItems).values(
      itemsToCreate.map((item, index) => ({
        ...item,
        requisitionId,
        sortOrder: index,
        unitId: item.unitId ?? baseUnitByItemId.get(item.itemId)!,
      })),
    );
  }

  private async replaceRequisitionItems(
    tx: DbTransaction,
    requisitionId: string,
    itemsToReplace: CreateInventoryRequisitionItemReq[],
    baseUnitByItemId: Map<string, string>,
  ): Promise<void> {
    await tx
      .delete(inventoryRequisitionItems)
      .where(eq(inventoryRequisitionItems.requisitionId, requisitionId));

    await this.createRequisitionItems(
      tx,
      requisitionId,
      itemsToReplace,
      baseUnitByItemId,
    );
  }

  private ensureRequisitionTypeValid(
    type: InventoryRequisitionType,
    productionJobId: string | null | undefined,
  ): void {
    if (type === InventoryRequisitionType.PRODUCTION && !productionJobId) {
      throw new AppException(ErrorCode.E233, HttpStatus.BAD_REQUEST);
    }
  }

  /** Phiếu chỉ gắn công đoạn của chính Job trên phiếu (`E374`); phiếu không lãnh cho Job thì không
   * gắn công đoạn. Trần lãnh vẫn tính trên cả Job (`validateRequisitionLines`). */
  private async ensureOperationInJob(
    db: Database | DbTransaction,
    requisition: {
      productionJobId: string | null;
      productionJobOperationId: string | null;
    },
  ): Promise<void> {
    const { productionJobId, productionJobOperationId } = requisition;
    if (!productionJobOperationId) return;

    const jobOperation = productionJobId
      ? await db.query.productionJobOperations.findFirst({
          columns: { id: true },
          where: { id: productionJobOperationId, productionJobId },
        })
      : undefined;

    if (!jobOperation) {
      throw new AppException(ErrorCode.E374, HttpStatus.BAD_REQUEST);
    }
  }

  /** Validate dòng phiếu, dùng ở `create`/`update` và `approve`. Trả về `itemId → unitId gốc` để
   * `create`/`update` mặc định `unitId` khi payload không gửi.
   *
   * Rules:
   * - `create`/`update` chỉ là cảnh báo sớm: chưa khoá tồn và chỉ thấy "Đã giữ" của phiếu `APPROVED`,
   *   nên nhiều phiếu nháp vẫn có thể cùng vượt tồn. `approve` (sau `FOR UPDATE`) mới là chốt thật.
   * - Thứ tự kiểm: không trùng `itemId` (`E228`) -> item tồn tại và là SUPPLY (`E229`) -> với
   *   `type = PRODUCTION`, item nằm trong BOM của Job (`E230`) -> `SL lãnh <= Có thể lãnh` (`E231`)
   *   -> có Job thì `SL lãnh <= SL BOM còn lại` (`E232`). */
  private async validateRequisitionLines(
    db: Database | DbTransaction,
    params: {
      type: InventoryRequisitionType;
      productionJobId: string | null;
      itemsToValidate: { itemId: string; quantity: number }[];
    },
  ): Promise<Map<string, string>> {
    const itemIds = params.itemsToValidate.map((item) => item.itemId);

    if (new Set(itemIds).size !== itemIds.length) {
      throw new AppException(ErrorCode.E228, HttpStatus.CONFLICT);
    }

    const foundItems = await db.query.items.findMany({
      columns: { id: true, type: true, unitId: true },
      where: { id: { in: itemIds }, deletedAt: { isNull: true } },
    });

    if (foundItems.length !== itemIds.length) {
      throw new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND);
    }

    if (foundItems.some((item) => item.type !== ItemType.SUPPLY)) {
      throw new AppException(ErrorCode.E229, HttpStatus.BAD_REQUEST);
    }

    const productionJobId =
      params.type === InventoryRequisitionType.PRODUCTION
        ? params.productionJobId
        : null;

    const jobDemandByItemId = new Map<string, number>();
    if (productionJobId) {
      // Job `PENDING` đã có snapshot vật tư nhưng chưa "Xác nhận kế hoạch" — chưa được lãnh.
      const job = await db.query.productionJobs.findFirst({
        columns: { status: true },
        where: { id: productionJobId },
      });
      if (job?.status === ProductionJobStatus.PENDING) {
        throw new AppException(ErrorCode.E087, HttpStatus.CONFLICT);
      }

      const jobIssues = await db.query.productionJobIssues.findMany({
        columns: { itemId: true, requiredQty: true },
        where: { productionJobId },
      });

      for (const jobIssue of jobIssues) {
        if (jobIssue.itemId) {
          jobDemandByItemId.set(jobIssue.itemId, jobIssue.requiredQty);
        }
      }

      if (itemIds.some((itemId) => !jobDemandByItemId.has(itemId))) {
        throw new AppException(ErrorCode.E230, HttpStatus.BAD_REQUEST);
      }
    }

    const [
      onHandBalances,
      reservedByItemId,
      issuedByItemId,
      awaitingIssueByItemId,
    ] = await Promise.all([
      db.query.inventoryBalances.findMany({
        columns: { itemId: true, quantity: true },
        where: { itemId: { in: itemIds } },
      }),
      getReservedQuantities(db, { itemIds }),
      productionJobId
        ? getIssuedQuantities(db, { productionJobId, itemIds })
        : Promise.resolve(new Map<string, number>()),
      productionJobId
        ? getAwaitingIssueQuantities(db, { productionJobId, itemIds })
        : Promise.resolve(new Map<string, number>()),
    ]);

    const onHandByItemId = new Map(
      onHandBalances.map((balance) => [balance.itemId, balance.quantity]),
    );

    for (const item of params.itemsToValidate) {
      const onHand = onHandByItemId.get(item.itemId) ?? 0;
      const reservedQuantity = reservedByItemId.get(item.itemId) ?? 0;
      const issuableQuantity = onHand - reservedQuantity;

      if (item.quantity > issuableQuantity) {
        throw new AppException(ErrorCode.E231, HttpStatus.CONFLICT);
      }

      if (productionJobId) {
        // Định mức BOM giữ 6 số lẻ, phiếu lãnh 4 số: so ở 4 số để lãnh đủ được định mức.
        const requiredQty = roundDecimal(
          jobDemandByItemId.get(item.itemId) ?? 0,
        );
        const issuedQty = issuedByItemId.get(item.itemId) ?? 0;
        const awaitingIssueQty = awaitingIssueByItemId.get(item.itemId) ?? 0;
        // Trừ cả phiếu `APPROVED` chưa xuất, để hai phiếu không cùng được duyệt vượt định mức.
        const remainingQty = roundDecimal(
          requiredQty - issuedQty - awaitingIssueQty,
        );

        if (item.quantity > remainingQty) {
          throw new AppException(ErrorCode.E232, HttpStatus.CONFLICT);
        }
      }
    }

    return new Map(foundItems.map((item) => [item.id, item.unitId]));
  }

  private async getInventoryRequisitionForUpdate(
    tx: DbTransaction,
    requisitionId: string,
  ) {
    const [inventoryRequisition] = await tx
      .select()
      .from(inventoryRequisitions)
      .where(eq(inventoryRequisitions.id, requisitionId))
      .for('update');

    if (!inventoryRequisition) {
      throw new AppException(ErrorCode.E223, HttpStatus.NOT_FOUND);
    }

    return inventoryRequisition;
  }

  /** Sửa hợp lệ khi `DRAFT`/`REJECTED` (`E224`); `REJECTED` được đưa về `DRAFT` luôn. Bắt buộc nhận
   * `tx` vì reopen là một write, phải cùng transaction với phần update (xem
   * `updateInventoryRequisition`). Khoá dòng phiếu trước khi đọc trạng thái để một lần gửi duyệt
   * đồng thời không bị reopen ghi đè. */
  private async ensureRequisitionEditable(
    tx: DbTransaction,
    requisitionId: string,
  ) {
    const inventoryRequisition = await this.getInventoryRequisitionForUpdate(
      tx,
      requisitionId,
    );

    if (
      inventoryRequisition.status !== InventoryRequisitionStatus.DRAFT &&
      inventoryRequisition.status !== InventoryRequisitionStatus.REJECTED
    ) {
      throw new AppException(ErrorCode.E224, HttpStatus.CONFLICT);
    }

    if (inventoryRequisition.status === InventoryRequisitionStatus.REJECTED) {
      await tx
        .update(inventoryRequisitions)
        .set({ status: InventoryRequisitionStatus.DRAFT })
        .where(eq(inventoryRequisitions.id, requisitionId));
    }

    return inventoryRequisition;
  }

  /** Bản chỉ đọc của `ensureRequisitionEditable` cho `send`: cùng cửa `DRAFT`/`REJECTED` nhưng không
   * reopen. */
  private async ensureRequisitionDraftOrRejected(
    requisitionId: string,
  ): Promise<void> {
    const inventoryRequisition =
      await this.db.query.inventoryRequisitions.findFirst({
        columns: { status: true },
        where: { id: requisitionId },
      });

    if (!inventoryRequisition) {
      throw new AppException(ErrorCode.E223, HttpStatus.NOT_FOUND);
    }

    if (
      inventoryRequisition.status !== InventoryRequisitionStatus.DRAFT &&
      inventoryRequisition.status !== InventoryRequisitionStatus.REJECTED
    ) {
      throw new AppException(ErrorCode.E224, HttpStatus.CONFLICT);
    }
  }
}
