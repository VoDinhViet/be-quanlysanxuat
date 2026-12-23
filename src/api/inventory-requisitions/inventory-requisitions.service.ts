import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, count, eq, gte, inArray, lt, or } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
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

const EDITABLE_STATUSES: InventoryRequisitionStatus[] = [
  InventoryRequisitionStatus.DRAFT,
  InventoryRequisitionStatus.REJECTED,
];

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

  async sendInventoryRequisition(
    requisitionId: string,
    userId: string,
  ): Promise<void> {
    await this.ensureRequisitionDraftOrRejected(requisitionId);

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

  async cancelInventoryRequisition(requisitionId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [lockedIssue] = await tx
        .select({ id: inventoryIssues.id })
        .from(inventoryIssues)
        .where(
          inArray(
            inventoryIssues.id,
            new QueryBuilder()
              .select({ id: inventoryRequisitions.inventoryIssueId })
              .from(inventoryRequisitions)
              .where(eq(inventoryRequisitions.id, requisitionId)),
          ),
        )
        .for('update');
      const inventoryRequisition = await this.getInventoryRequisitionForUpdate(
        tx,
        requisitionId,
      );

      const closedStatuses: InventoryRequisitionStatus[] = [
        InventoryRequisitionStatus.ISSUED,
        InventoryRequisitionStatus.CANCELLED,
      ];
      if (closedStatuses.includes(inventoryRequisition.status)) {
        throw new AppException(ErrorCode.E224, HttpStatus.CONFLICT);
      }

      if (inventoryRequisition.inventoryIssueId !== (lockedIssue?.id ?? null)) {
        throw new AppException(ErrorCode.E098, HttpStatus.CONFLICT);
      }

      if (lockedIssue) {
        await tx
          .update(inventoryIssues)
          .set({ status: InventoryDocumentStatus.CANCELLED })
          .where(
            and(
              eq(inventoryIssues.id, lockedIssue.id),
              eq(inventoryIssues.status, InventoryDocumentStatus.DRAFT),
            ),
          );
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
      const issuableQuantity = roundDecimal(onHand - reservedQuantity);

      if (item.quantity > issuableQuantity) {
        throw new AppException(ErrorCode.E231, HttpStatus.CONFLICT);
      }

      if (productionJobId) {
        const requiredQty = roundDecimal(
          jobDemandByItemId.get(item.itemId) ?? 0,
        );
        const issuedQty = issuedByItemId.get(item.itemId) ?? 0;
        const awaitingIssueQty = awaitingIssueByItemId.get(item.itemId) ?? 0;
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

  private async ensureRequisitionEditable(
    tx: DbTransaction,
    requisitionId: string,
  ) {
    const inventoryRequisition = await this.getInventoryRequisitionForUpdate(
      tx,
      requisitionId,
    );

    if (!EDITABLE_STATUSES.includes(inventoryRequisition.status)) {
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

    if (!EDITABLE_STATUSES.includes(inventoryRequisition.status)) {
      throw new AppException(ErrorCode.E224, HttpStatus.CONFLICT);
    }
  }
}
