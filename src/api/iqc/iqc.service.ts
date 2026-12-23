import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  count,
  desc,
  eq,
  getTableColumns,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import {
  DocumentType,
  generateDocumentCode,
  generateDocumentCodes,
} from '../../common/utils/document-sequence.js';
import {
  buildXlsxBuffer,
  XLSX_MIME,
  ensureExportWithinLimit,
  EXPORT_ROW_LIMIT,
} from '../../common/utils/excel.js';
import { hasFields } from '../../common/utils/object.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { getFileTimestamp, vnToday, vnZone } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  businessPartners,
  inventoryReceiptItems,
  inventoryReceipts,
  IqcDisposition,
  IqcResult,
  IqcStatus,
  items,
  outsourcingOrderItems,
  outsourcingOrders,
  outsourcingReceiptItems,
  outsourcingReceipts,
  productionJobOperations,
  productionJobs,
  purchaseOrders,
  QualityEvidenceKind,
  QualityInspectionDecision,
  QualityInspectionOriginType,
  QualityInspectionStatus,
  QualityInspectionType,
  qualityInspectionResults,
  qualityInspections,
  type QualityInspectionSelect,
  suppliers,
  units,
  users,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { FilesService } from '../files/files.service.js';
import { syncReceiptIqcStatus } from '../inventory-receipts/inventory-receipts.write.js';
import { recomputeOutsourcingOrderStatus } from '../outsourcing-orders/outsourcing-orders.query.js';
import { SupplierReturnsService } from '../supplier-returns/supplier-returns.service.js';
import type { ConfirmIqcReq } from './schemas/confirm-iqc.req.schema.js';
import type { CreateIqcReq } from './schemas/create-iqc.req.schema.js';
import type { ExportIqcReq } from './schemas/export-iqc.req.schema.js';
import type { GetIqcsReq } from './schemas/get-iqcs.req.schema.js';
import type { UpdateIqcReq } from './schemas/update-iqc.req.schema.js';
import { IQC_EXPORT_COLUMNS, type IqcExport } from './iqc.export.js';
import { linkQcFiles } from './iqc.write.js';
import { mapToQualityInspectionStatus } from './quality-inspection-status.js';
import { roundDecimal } from '../../common/utils/decimal.js';
import { z } from 'zod';
import {
  iqcStatsResSchema,
  type IqcStatsRes,
} from './schemas/iqc-stats.res.schema.js';
import { iqcResSchema, type IqcRes } from './schemas/iqc.res.schema.js';
import {
  pageIqcResSchema,
  type PageIqcRes,
} from './schemas/page-iqc.res.schema.js';
import { syncJobStatus } from '../production-jobs/production-job-status.js';

type IqcSavableInspection = Pick<
  QualityInspectionSelect,
  | 'quantity'
  | 'status'
  | 'requestedAt'
  | 'originType'
  | 'originId'
  | 'inventoryReceiptItemId'
  | 'purchaseOrderId'
  | 'supplierId'
  | 'itemId'
  | 'itemCode'
  | 'itemName'
  | 'productionJobId'
>;

const creatorUsers = alias(users, 'iqc_creator');
const confirmerUsers = alias(users, 'iqc_confirmer');
const resolverUsers = alias(users, 'iqc_resolver');

const inspectedItemCode = sql<string>`coalesce(${items.code}, ${qualityInspections.itemCode})`;
const inspectedItemName = sql<string>`coalesce(${items.name}, ${qualityInspections.itemName})`;

@Injectable()
export class IqcService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly filesService: FilesService,
    private readonly supplierReturnsService: SupplierReturnsService,
  ) {}

  async getIqcs(query: GetIqcsReq): Promise<OffsetPaginatedDto<PageIqcRes>> {
    const where = this.buildIqcFilter(query);

    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: qualityInspections.id,
          code: qualityInspections.inspectionNo,
          inventoryReceipt: getTableColumns(inventoryReceipts),
          purchaseOrder: getTableColumns(purchaseOrders),
          productionJob: getTableColumns(productionJobs),
          productionJobOperation: getTableColumns(productionJobOperations),
          supplier: getTableColumns(suppliers),
          partner: getTableColumns(businessPartners),
          itemCode: inspectedItemCode,
          itemName: inspectedItemName,
          item: getTableColumns(items),
          unit: getTableColumns(units),
          quantity: qualityInspections.quantity,
          inspectionDate: qualityInspections.requestedAt,
          result: qualityInspections.decision,
          disposition: qualityInspections.disposition,
          status: qualityInspections.status,
          reason: qualityInspections.reason,
          note: qualityInspections.note,
          creatorBy: getTableColumns(creatorUsers),
          createdAt: qualityInspections.createdAt,
          updatedAt: qualityInspections.updatedAt,
        })
        .from(qualityInspections)
        .leftJoin(items, eq(items.id, qualityInspections.itemId))
        .leftJoin(units, eq(units.id, items.unitId))
        .leftJoin(suppliers, eq(suppliers.id, qualityInspections.supplierId))
        .leftJoin(
          businessPartners,
          eq(businessPartners.id, qualityInspections.partnerId),
        )
        .leftJoin(
          inventoryReceipts,
          and(
            eq(
              qualityInspections.originType,
              QualityInspectionOriginType.INVENTORY_RECEIPT,
            ),
            eq(qualityInspections.originId, inventoryReceipts.id),
          ),
        )
        .leftJoin(
          purchaseOrders,
          eq(purchaseOrders.id, qualityInspections.purchaseOrderId),
        )
        .leftJoin(
          productionJobs,
          eq(productionJobs.id, qualityInspections.productionJobId),
        )
        .leftJoin(
          productionJobOperations,
          eq(
            productionJobOperations.id,
            qualityInspections.productionJobOperationId,
          ),
        )
        .leftJoin(
          creatorUsers,
          eq(creatorUsers.id, qualityInspections.createdBy),
        )
        .where(where)
        .orderBy(desc(qualityInspections.inspectionNo))
        .limit(query.limit)
        .offset(getOffset(query)),
      this.db.select({ total: count() }).from(qualityInspections).where(where),
    ]);

    return new OffsetPaginatedDto(
      z.array(pageIqcResSchema).parse(
        rows.map(({ unit, ...row }) => ({
          ...row,
          item: row.item ? { ...row.item, unit } : null,
        })),
      ),
      new OffsetPaginationDto(total, query),
    );
  }

  async exportIqc(query: ExportIqcReq): Promise<StreamableFile> {
    const where = this.buildIqcFilter(query);

    const exportedInspections = await this.db
      .select({
        code: qualityInspections.inspectionNo,
        supplierName: suppliers.name,
        partnerName: businessPartners.name,
        itemCode: inspectedItemCode,
        itemName: inspectedItemName,
        unitName: units.name,
        quantity: qualityInspections.quantity,
        inspectionDate: qualityInspections.requestedAt,
        result: qualityInspections.decision,
        disposition: qualityInspections.disposition,
        status: qualityInspections.status,
        reason: qualityInspections.reason,
        note: qualityInspections.note,
        creatorName: creatorUsers.fullName,
        createdAt: qualityInspections.createdAt,
      })
      .from(qualityInspections)
      .leftJoin(items, eq(items.id, qualityInspections.itemId))
      .leftJoin(units, eq(units.id, items.unitId))
      .leftJoin(suppliers, eq(suppliers.id, qualityInspections.supplierId))
      .leftJoin(
        businessPartners,
        eq(businessPartners.id, qualityInspections.partnerId),
      )
      .leftJoin(creatorUsers, eq(creatorUsers.id, qualityInspections.createdBy))
      .where(where)
      .orderBy(desc(qualityInspections.inspectionNo))
      .limit(EXPORT_ROW_LIMIT + 1);
    ensureExportWithinLimit(exportedInspections.length);

    const buffer = await buildXlsxBuffer(
      'IQC',
      IQC_EXPORT_COLUMNS,
      exportedInspections as IqcExport[],
    );
    const fileName = `iqc-${getFileTimestamp()}.xlsx`;

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  async getIqcStats(): Promise<IqcStatsRes> {
    const [row] = await this.db
      .select({
        total: count(
          sql`case when ${qualityInspections.status} <> ${QualityInspectionStatus.CANCELLED} then 1 end`,
        ),
        cancelled: count(
          sql`case when ${qualityInspections.status} = ${QualityInspectionStatus.CANCELLED} then 1 end`,
        ),
        notInspected: count(
          sql`case when ${qualityInspections.status} = ${QualityInspectionStatus.DRAFT} then 1 end`,
        ),
        pass: count(
          sql`case when ${qualityInspections.decision} = ${IqcResult.PASS} then 1 end`,
        ),
        fail: count(
          sql`case when ${qualityInspections.decision} = ${IqcResult.FAIL} then 1 end`,
        ),
        pending: count(
          sql`case when ${qualityInspections.status} = ${QualityInspectionStatus.PENDING} then 1 end`,
        ),
        waitingReturn: count(
          sql`case when ${qualityInspections.status} = ${QualityInspectionStatus.IN_PROGRESS} then 1 end`,
        ),
        completed: count(
          sql`case when ${qualityInspections.status} = ${QualityInspectionStatus.COMPLETED} then 1 end`,
        ),
      })
      .from(qualityInspections)
      .where(eq(qualityInspections.inspectionType, QualityInspectionType.IQC));

    return iqcStatsResSchema.parse(row);
  }

  async createIqc(body: CreateIqcReq, userId: string): Promise<void> {
    await this.ensureSupplierExists(body.supplierId);
    await this.ensureItemExists(body.itemId);
    if (body.inventoryReceiptId) {
      await this.ensureInventoryReceiptExists(body.inventoryReceiptId);
    }
    if (body.purchaseOrderId) {
      await this.ensurePurchaseOrderExists(body.purchaseOrderId);
    }

    if (body.disposition && body.result !== IqcResult.FAIL) {
      throw new AppException(ErrorCode.E139, HttpStatus.BAD_REQUEST);
    }

    const status = this.resolveIqcStatus(body.result, body.disposition);
    if (status === IqcStatus.WAITING_RETURN) {
      throw new AppException(ErrorCode.E397, HttpStatus.BAD_REQUEST);
    }
    const {
      inventoryReceiptId,
      purchaseOrderId,
      supplierId,
      itemId,
      quantity,
      inspectionDate,
      result,
      disposition,
      reason,
      note,
    } = body;
    const decision = result as QualityInspectionDecision | undefined;
    const receiptItemsOfItem = inventoryReceiptId
      ? await this.db
          .select({ id: inventoryReceiptItems.id })
          .from(inventoryReceiptItems)
          .where(
            and(
              eq(inventoryReceiptItems.receiptId, inventoryReceiptId),
              eq(inventoryReceiptItems.itemId, itemId),
            ),
          )
      : [];
    if (inventoryReceiptId && receiptItemsOfItem.length !== 1) {
      throw new AppException(ErrorCode.E398, HttpStatus.BAD_REQUEST);
    }
    const origin = {
      inventoryReceiptItemId: receiptItemsOfItem[0]?.id ?? null,
      originType: inventoryReceiptId
        ? QualityInspectionOriginType.INVENTORY_RECEIPT
        : QualityInspectionOriginType.MANUAL,
      originId: inventoryReceiptId ?? null,
    };

    await this.db.transaction(async (tx) => {
      const year = vnZone(inspectionDate).getFullYear();
      const code = await generateDocumentCode(tx, DocumentType.IQC, year);

      const [inspection] = await tx
        .insert(qualityInspections)
        .values({
          inspectionNo: code,
          inspectionType: QualityInspectionType.IQC,
          ...origin,
          purchaseOrderId,
          supplierId,
          itemId,
          quantity,
          requestedAt: inspectionDate,
          decision,
          disposition: result ? disposition : undefined,
          status: mapToQualityInspectionStatus(status),
          reason,
          note,
          attemptCount: result ? 1 : 0,
          createdBy: userId,
        })
        .returning({ id: qualityInspections.id });

      if (result) {
        await tx.insert(qualityInspectionResults).values({
          qualityInspectionId: inspection.id,
          inspectionType: QualityInspectionType.IQC,
          quantity,
          attemptNo: 1,
          inspectedAt: inspectionDate,
          decision: decision!,
          disposition,
          resultingStatus: mapToQualityInspectionStatus(status),
          inspectedBy: userId,
        });
      }

      await syncReceiptIqcStatus(tx, origin);
    });
  }

  async createInspectionsFromReceipt(
    tx: DbTransaction,
    params: {
      inventoryReceiptId: string;
      supplierId: string | null;
      partnerId: string | null;
      reason: string | null;
      inspectionDate: Date;
      lines: {
        inventoryReceiptItemId: string;
        purchaseOrderId: string | null;
        itemId: string;
        quantity: number;
        note: string | null;
      }[];
      userId: string;
    },
  ): Promise<void> {
    if (!params.lines.length) {
      return;
    }

    const codes = await this.generateIqcCodes(
      tx,
      params.inspectionDate,
      params.lines.length,
    );

    await tx.insert(qualityInspections).values(
      params.lines.map((line, index) => ({
        inspectionNo: codes[index],
        inspectionType: QualityInspectionType.IQC,
        originType: QualityInspectionOriginType.INVENTORY_RECEIPT,
        originId: params.inventoryReceiptId,
        inventoryReceiptItemId: line.inventoryReceiptItemId,
        purchaseOrderId: line.purchaseOrderId,
        supplierId: params.supplierId,
        partnerId: params.partnerId,
        reason: params.reason,
        itemId: line.itemId,
        quantity: line.quantity,
        note: line.note,
        requestedAt: params.inspectionDate,
        status: QualityInspectionStatus.DRAFT,
        createdBy: params.userId,
      })),
    );
  }

  async createInspectionsFromOutsourcingReceipt(
    tx: DbTransaction,
    params: {
      outsourcingReceiptId: string;
      supplierId: string;
      inspectionDate: Date;
      lines: {
        outsourcingReceiptItemId: string;
        itemId: string | null;
        itemCode: string;
        itemName: string;
        quantity: number;
        productionJobId: string | null;
        productionJobOperationId: string | null;
      }[];
      userId: string;
    },
  ): Promise<void> {
    if (!params.lines.length) {
      return;
    }

    const codes = await this.generateIqcCodes(
      tx,
      params.inspectionDate,
      params.lines.length,
    );

    await tx.insert(qualityInspections).values(
      params.lines.map((line, index) => ({
        inspectionNo: codes[index],
        inspectionType: QualityInspectionType.IQC,
        originType: QualityInspectionOriginType.OUTSOURCING_RECEIPT_ITEM,
        originId: line.outsourcingReceiptItemId,
        productionJobId: line.productionJobId,
        productionJobOperationId: line.productionJobOperationId,
        supplierId: params.supplierId,
        itemId: line.itemId,
        itemCode: line.itemCode,
        itemName: line.itemName,
        quantity: line.quantity,
        requestedAt: params.inspectionDate,
        status: QualityInspectionStatus.DRAFT,
        createdBy: params.userId,
      })),
    );
  }

  async getIqc(iqcId: string): Promise<IqcRes> {
    const [row] = await this.db
      .select({
        id: qualityInspections.id,
        code: qualityInspections.inspectionNo,
        inventoryReceipt: getTableColumns(inventoryReceipts),
        outsourcingReceipt: getTableColumns(outsourcingReceipts),
        productionJob: getTableColumns(productionJobs),
        productionJobOperation: getTableColumns(productionJobOperations),
        purchaseOrder: getTableColumns(purchaseOrders),
        supplier: getTableColumns(suppliers),
        partner: getTableColumns(businessPartners),
        itemCode: inspectedItemCode,
        itemName: inspectedItemName,
        item: getTableColumns(items),
        unit: getTableColumns(units),
        quantity: qualityInspections.quantity,
        inspectionDate: qualityInspections.requestedAt,
        result: qualityInspections.decision,
        disposition: qualityInspections.disposition,
        status: qualityInspections.status,
        reason: qualityInspections.reason,
        note: qualityInspections.note,
        resultNote: qualityInspections.decisionNote,
        dispositionNote: qualityInspections.dispositionNote,
        okQty: qualityInspections.okQty,
        ngQty: qualityInspections.ngQty,
        confirmerBy: getTableColumns(confirmerUsers),
        confirmedAt: qualityInspections.startedAt,
        resolverBy: getTableColumns(resolverUsers),
        resolvedAt: qualityInspections.approvedAt,
        creatorBy: getTableColumns(creatorUsers),
        createdAt: qualityInspections.createdAt,
        updatedAt: qualityInspections.updatedAt,
      })
      .from(qualityInspections)
      .leftJoin(items, eq(items.id, qualityInspections.itemId))
      .leftJoin(units, eq(units.id, items.unitId))
      .leftJoin(suppliers, eq(suppliers.id, qualityInspections.supplierId))
      .leftJoin(
        businessPartners,
        eq(businessPartners.id, qualityInspections.partnerId),
      )
      .leftJoin(
        inventoryReceipts,
        and(
          eq(
            qualityInspections.originType,
            QualityInspectionOriginType.INVENTORY_RECEIPT,
          ),
          eq(qualityInspections.originId, inventoryReceipts.id),
        ),
      )
      .leftJoin(
        outsourcingReceiptItems,
        and(
          eq(
            qualityInspections.originType,
            QualityInspectionOriginType.OUTSOURCING_RECEIPT_ITEM,
          ),
          eq(qualityInspections.originId, outsourcingReceiptItems.id),
        ),
      )
      .leftJoin(
        outsourcingReceipts,
        eq(
          outsourcingReceipts.id,
          outsourcingReceiptItems.outsourcingReceiptId,
        ),
      )
      .leftJoin(
        purchaseOrders,
        eq(purchaseOrders.id, qualityInspections.purchaseOrderId),
      )
      .leftJoin(
        productionJobs,
        eq(productionJobs.id, qualityInspections.productionJobId),
      )
      .leftJoin(
        productionJobOperations,
        eq(
          productionJobOperations.id,
          qualityInspections.productionJobOperationId,
        ),
      )
      .leftJoin(
        confirmerUsers,
        eq(confirmerUsers.id, qualityInspections.inspectedBy),
      )
      .leftJoin(
        resolverUsers,
        eq(resolverUsers.id, qualityInspections.approvedBy),
      )
      .leftJoin(creatorUsers, eq(creatorUsers.id, qualityInspections.createdBy))
      .where(
        and(
          eq(qualityInspections.inspectionType, QualityInspectionType.IQC),
          eq(qualityInspections.id, iqcId),
        ),
      )
      .limit(1);

    if (!row) {
      throw new AppException(ErrorCode.E138, HttpStatus.NOT_FOUND);
    }

    const [latestAttempt, supplierReturn] = await Promise.all([
      this.getLatestAttempt(iqcId),
      this.db.query.supplierReturns.findFirst({
        where: { qualityInspectionId: iqcId },
        columns: { id: true, code: true, status: true },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const evidences = latestAttempt?.evidences ?? [];
    const { unit, ...inspection } = row;

    return iqcResSchema.parse({
      ...inspection,
      item: inspection.item ? { ...inspection.item, unit } : null,
      qcEvidence: evidences.filter(
        (evidence) => evidence.kind === QualityEvidenceKind.QC_EVIDENCE,
      ),
      dispositionEvidence: evidences.filter(
        (evidence) =>
          evidence.kind === QualityEvidenceKind.DISPOSITION_EVIDENCE,
      ),
      supplierReturn: supplierReturn ?? null,
    });
  }

  private buildIqcFilter(filters: ExportIqcReq): SQL | undefined {
    const keyword = filters.q ? containsPattern(filters.q) : undefined;

    return and(
      eq(qualityInspections.inspectionType, QualityInspectionType.IQC),
      keyword
        ? unaccentILike(qualityInspections.inspectionNo, keyword)
        : undefined,
      filters.supplierId
        ? eq(qualityInspections.supplierId, filters.supplierId)
        : undefined,
      filters.partnerId
        ? eq(qualityInspections.partnerId, filters.partnerId)
        : undefined,
      filters.result
        ? eq(
            qualityInspections.decision,
            filters.result as string as QualityInspectionDecision,
          )
        : undefined,
      filters.disposition
        ? eq(qualityInspections.disposition, filters.disposition)
        : undefined,
      filters.status
        ? eq(qualityInspections.status, filters.status)
        : undefined,
    );
  }

  private async getLatestAttempt(qualityInspectionId: string) {
    return this.db.query.qualityInspectionResults.findFirst({
      where: { qualityInspectionId },
      orderBy: { attemptNo: 'desc' },
      with: { evidences: { with: { file: true } } },
    });
  }

  private resolveIqcStatus(
    result: IqcResult | undefined,
    disposition: IqcDisposition | undefined,
  ): IqcStatus {
    if (!result) {
      return IqcStatus.NOT_INSPECTED;
    }
    if (result === IqcResult.PASS) {
      return IqcStatus.COMPLETED;
    }
    if (!disposition) {
      return IqcStatus.PENDING;
    }
    return disposition === IqcDisposition.CONCESSION
      ? IqcStatus.COMPLETED
      : IqcStatus.WAITING_RETURN;
  }

  async confirmIqc(
    iqcId: string,
    body: ConfirmIqcReq,
    userId: string,
  ): Promise<void> {
    const inspection = await this.ensureIqcSavable(iqcId);

    if (body.disposition && body.result !== IqcResult.FAIL) {
      throw new AppException(ErrorCode.E139, HttpStatus.BAD_REQUEST);
    }
    this.validateDecision(body, inspection.quantity);

    await this.filesService.linkFiles([
      ...(body.qcEvidenceFileIds ?? []),
      ...(body.dispositionEvidenceFileIds ?? []),
    ]);

    const status = this.resolveIqcStatus(body.result, body.disposition);

    if (status === IqcStatus.WAITING_RETURN && !inspection.supplierId) {
      throw new AppException(ErrorCode.E254, HttpStatus.BAD_REQUEST);
    }

    const isPass = body.result === IqcResult.PASS;
    const inspectionDate = body.inspectionDate ?? inspection.requestedAt;
    const disposition = body.disposition ?? null;
    const dispositionNote = isPass ? null : (body.dispositionNote ?? null);
    const isSort = disposition === IqcDisposition.SORT;
    const okQty = isSort ? (body.okQty ?? null) : null;
    const ngQty = isSort ? (body.ngQty ?? null) : null;

    const decision = {
      decision: body.result as string as QualityInspectionDecision,
      decisionNote: body.resultNote ?? null,
      disposition,
      dispositionNote,
      okQty,
      ngQty,
    };

    const returnTarget =
      status === IqcStatus.WAITING_RETURN
        ? { quantity: this.resolveReturnQuantity(inspection, body) }
        : null;

    await this.db.transaction(async (tx) => {
      const [locked] = await tx
        .select({
          startedAt: qualityInspections.startedAt,
          approvedAt: qualityInspections.approvedAt,
          status: qualityInspections.status,
          attemptCount: qualityInspections.attemptCount,
        })
        .from(qualityInspections)
        .where(eq(qualityInspections.id, iqcId))
        .for('update');

      if (locked?.status === QualityInspectionStatus.CANCELLED) {
        throw new AppException(ErrorCode.E288, HttpStatus.CONFLICT);
      }
      if (!locked || locked.status === QualityInspectionStatus.IN_PROGRESS) {
        throw new AppException(ErrorCode.E159, HttpStatus.CONFLICT);
      }
      if (locked.status === QualityInspectionStatus.COMPLETED) {
        throw new AppException(ErrorCode.E354, HttpStatus.CONFLICT);
      }

      const outsourcingOrderId = await this.lockOutsourcingOrderOfIqc(
        tx,
        inspection,
      );
      const attemptNo = locked.attemptCount + 1;

      const audit: {
        inspectedBy?: string;
        startedAt?: Date;
        approvedBy?: string | null;
        approvedAt?: Date | null;
      } = {};

      if (locked.startedAt === null) {
        audit.inspectedBy = userId;
        audit.startedAt = new Date();
      }

      if (!disposition) {
        audit.approvedBy = null;
        audit.approvedAt = null;
      } else if (locked.approvedAt === null) {
        audit.approvedBy = userId;
        audit.approvedAt = new Date();
      }

      const dbStatus = mapToQualityInspectionStatus(status);

      const [attempt] = await tx
        .insert(qualityInspectionResults)
        .values({
          ...decision,
          qualityInspectionId: iqcId,
          inspectionType: QualityInspectionType.IQC,
          quantity: inspection.quantity,
          attemptNo,
          inspectedAt: inspectionDate,
          resultingStatus: dbStatus,
          inspectedBy: userId,
        })
        .returning({ id: qualityInspectionResults.id });

      await tx
        .update(qualityInspections)
        .set({
          ...decision,
          requestedAt: inspectionDate,
          status: dbStatus,
          attemptCount: attemptNo,
          ...audit,
        })
        .where(eq(qualityInspections.id, iqcId));

      if (status === IqcStatus.COMPLETED && inspection.productionJobId) {
        await syncJobStatus(tx, inspection.productionJobId, userId);
      }

      await linkQcFiles(
        tx,
        attempt.id,
        QualityEvidenceKind.QC_EVIDENCE,
        body.qcEvidenceFileIds ?? [],
      );
      await linkQcFiles(
        tx,
        attempt.id,
        QualityEvidenceKind.DISPOSITION_EVIDENCE,
        isPass ? [] : (body.dispositionEvidenceFileIds ?? []),
      );

      if (returnTarget) {
        const inventoryReceiptId =
          inspection.originType ===
          QualityInspectionOriginType.INVENTORY_RECEIPT
            ? inspection.originId
            : null;
        const outsourcingReceiptItemId =
          inspection.originType ===
          QualityInspectionOriginType.OUTSOURCING_RECEIPT_ITEM
            ? inspection.originId
            : null;
        const outsourcingReceiptId = outsourcingReceiptItemId
          ? ((
              await tx.query.outsourcingReceiptItems.findFirst({
                columns: { outsourcingReceiptId: true },
                where: { id: outsourcingReceiptItemId },
              })
            )?.outsourcingReceiptId ?? null)
          : null;

        await this.supplierReturnsService.createFromIqcDisposition(tx, {
          qualityInspectionId: iqcId,
          qualityInspectionResultId: attempt.id,
          supplierId: inspection.supplierId!,
          itemId: inspection.itemId,
          itemCode: inspection.itemCode,
          itemName: inspection.itemName,
          quantity: returnTarget.quantity,
          purchaseOrderId: inspection.purchaseOrderId,
          inventoryReceiptId,
          inventoryReceiptItemId: inspection.inventoryReceiptItemId,
          outsourcingReceiptId,
          outsourcingReceiptItemId,
          returnDate: vnToday(),
          userId,
        });
      }

      if (outsourcingOrderId) {
        await recomputeOutsourcingOrderStatus(tx, outsourcingOrderId);
      }

      await syncReceiptIqcStatus(tx, inspection);
    });
  }

  private async lockOutsourcingOrderOfIqc(
    tx: DbTransaction,
    inspection: {
      originType: QualityInspectionOriginType;
      originId: string | null;
    },
  ): Promise<string | undefined> {
    if (
      inspection.originType !==
      QualityInspectionOriginType.OUTSOURCING_RECEIPT_ITEM
    ) {
      return undefined;
    }

    const [order] = await tx
      .select({ outsourcingOrderId: outsourcingOrders.id })
      .from(outsourcingReceiptItems)
      .innerJoin(
        outsourcingOrderItems,
        eq(
          outsourcingOrderItems.id,
          outsourcingReceiptItems.outsourcingOrderItemId,
        ),
      )
      .innerJoin(
        outsourcingOrders,
        eq(outsourcingOrders.id, outsourcingOrderItems.outsourcingOrderId),
      )
      .where(eq(outsourcingReceiptItems.id, inspection.originId!))
      .for('no key update', { of: outsourcingOrders });

    return order?.outsourcingOrderId;
  }

  private validateDecision(body: ConfirmIqcReq, quantity: number): void {
    const hasSplit = body.okQty != null || body.ngQty != null;

    if (body.disposition !== IqcDisposition.SORT) {
      if (hasSplit) {
        throw new AppException(ErrorCode.E161, HttpStatus.BAD_REQUEST);
      }
      return;
    }

    if (body.okQty == null || body.ngQty == null) {
      throw new AppException(ErrorCode.E162, HttpStatus.BAD_REQUEST);
    }

    if (roundDecimal(body.ngQty) <= 0) {
      throw new AppException(ErrorCode.E396, HttpStatus.BAD_REQUEST);
    }

    const sortedQuantity = body.okQty + body.ngQty;
    if (roundDecimal(sortedQuantity) !== roundDecimal(quantity)) {
      throw new AppException(ErrorCode.E160, HttpStatus.BAD_REQUEST);
    }
  }

  private resolveReturnQuantity(
    inspection: { quantity: number },
    body: ConfirmIqcReq,
  ): number {
    if (body.disposition === IqcDisposition.SORT && body.ngQty != null) {
      return body.ngQty;
    }
    return inspection.quantity;
  }

  private async ensureIqcSavable(iqcId: string): Promise<IqcSavableInspection> {
    const inspection = await this.db.query.qualityInspections.findFirst({
      columns: {
        quantity: true,
        status: true,
        requestedAt: true,
        originType: true,
        originId: true,
        inventoryReceiptItemId: true,
        purchaseOrderId: true,
        supplierId: true,
        itemId: true,
        itemCode: true,
        itemName: true,
        productionJobId: true,
      },
      where: { inspectionType: QualityInspectionType.IQC, id: iqcId },
    });

    if (!inspection) {
      throw new AppException(ErrorCode.E138, HttpStatus.NOT_FOUND);
    }

    if (inspection.status === QualityInspectionStatus.CANCELLED) {
      throw new AppException(ErrorCode.E288, HttpStatus.CONFLICT);
    }
    if (inspection.status === QualityInspectionStatus.IN_PROGRESS) {
      throw new AppException(ErrorCode.E159, HttpStatus.CONFLICT);
    }
    if (inspection.status === QualityInspectionStatus.COMPLETED) {
      throw new AppException(ErrorCode.E354, HttpStatus.CONFLICT);
    }

    return inspection;
  }

  async deleteIqc(iqcId: string): Promise<void> {
    const inspection = await this.db.query.qualityInspections.findFirst({
      columns: {
        status: true,
        originType: true,
        originId: true,
        productionJobId: true,
      },
      where: { inspectionType: QualityInspectionType.IQC, id: iqcId },
    });

    if (!inspection) {
      throw new AppException(ErrorCode.E138, HttpStatus.NOT_FOUND);
    }
    if (
      inspection.status !== QualityInspectionStatus.DRAFT ||
      inspection.originType !== QualityInspectionOriginType.MANUAL
    ) {
      throw new AppException(ErrorCode.E206, HttpStatus.CONFLICT);
    }

    await this.db.transaction(async (tx) => {
      const deleted = await tx
        .delete(qualityInspections)
        .where(
          and(
            eq(qualityInspections.id, iqcId),
            eq(qualityInspections.status, QualityInspectionStatus.DRAFT),
          ),
        )
        .returning({ id: qualityInspections.id });
      if (!deleted.length) {
        throw new AppException(ErrorCode.E206, HttpStatus.CONFLICT);
      }

      await syncReceiptIqcStatus(tx, inspection);

      if (inspection.productionJobId) {
        await syncJobStatus(tx, inspection.productionJobId, null);
      }
    });
  }

  async updateIqc(iqcId: string, body: UpdateIqcReq): Promise<void> {
    await this.ensureIqcConfirmed(iqcId);

    const fieldsToUpdate = { requestedAt: body.inspectionDate };
    if (!hasFields(fieldsToUpdate)) {
      return;
    }

    await this.db
      .update(qualityInspections)
      .set(fieldsToUpdate)
      .where(eq(qualityInspections.id, iqcId));
  }

  private async ensureIqcConfirmed(iqcId: string): Promise<void> {
    const inspection = await this.db.query.qualityInspections.findFirst({
      columns: { id: true, status: true },
      where: { inspectionType: QualityInspectionType.IQC, id: iqcId },
    });

    if (!inspection) {
      throw new AppException(ErrorCode.E138, HttpStatus.NOT_FOUND);
    }

    if (inspection.status === QualityInspectionStatus.CANCELLED) {
      throw new AppException(ErrorCode.E288, HttpStatus.CONFLICT);
    }
    if (inspection.status === QualityInspectionStatus.DRAFT) {
      throw new AppException(ErrorCode.E144, HttpStatus.CONFLICT);
    }
  }

  private async generateIqcCodes(
    tx: DbTransaction,
    inspectionDate: Date,
    quantity: number,
  ): Promise<string[]> {
    const year = vnZone(inspectionDate).getFullYear();

    return generateDocumentCodes(tx, DocumentType.IQC, year, quantity);
  }

  private async ensureSupplierExists(supplierId: string): Promise<void> {
    const existing = await this.db.query.suppliers.findFirst({
      columns: { id: true },
      where: { id: supplierId, deletedAt: { isNull: true } },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E019, HttpStatus.NOT_FOUND);
    }
  }

  private async ensureItemExists(itemId: string): Promise<void> {
    const existing = await this.db.query.items.findFirst({
      columns: { id: true },
      where: { id: itemId, deletedAt: { isNull: true } },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND);
    }
  }

  private async ensureInventoryReceiptExists(
    inventoryReceiptId: string,
  ): Promise<void> {
    const existing = await this.db.query.inventoryReceipts.findFirst({
      columns: { id: true },
      where: { id: inventoryReceiptId },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E096, HttpStatus.NOT_FOUND);
    }
  }

  private async ensurePurchaseOrderExists(
    purchaseOrderId: string,
  ): Promise<void> {
    const existing = await this.db.query.purchaseOrders.findFirst({
      columns: { id: true },
      where: { id: purchaseOrderId },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E121, HttpStatus.NOT_FOUND);
    }
  }
}
