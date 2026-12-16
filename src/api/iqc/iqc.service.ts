import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { and, count, desc, eq, getTableColumns, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import {
  DocumentType,
  generateDocumentCode,
  generateDocumentCodes,
} from '../../common/utils/document-sequence.js';
import { buildXlsxBuffer, XLSX_MIME } from '../../common/utils/excel.js';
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
import { closeJobIfQcCovered } from '../oqc/oqc.query.js';
import { recomputeOutsourcingOrderStatus } from '../outsourcing-orders/outsourcing-orders.query.js';
import { SupplierReturnsService } from '../supplier-returns/supplier-returns.service.js';
import { ConfirmIqcReqDto } from './dto/confirm-iqc.req.dto.js';
import { CreateIqcReqDto } from './dto/create-iqc.req.dto.js';
import { ExportIqcReqDto } from './dto/export-iqc.req.dto.js';
import { GetIqcsReqDto } from './dto/get-iqcs.req.dto.js';
import { IqcResDto } from './dto/iqc.res.dto.js';
import { IqcStatsResDto } from './dto/iqc-stats.res.dto.js';
import { PageIqcResDto } from './dto/page-iqc.res.dto.js';
import { UpdateIqcReqDto } from './dto/update-iqc.req.dto.js';
import { IQC_EXPORT_COLUMNS, type IqcExport } from './iqc.export.js';
import { linkQcFiles } from './iqc.write.js';
import { mapToQualityInspectionStatus } from './quality-inspection-status.js';
import { roundDecimal } from '../../common/utils/decimal.js';

// `supplierId` có thể null: dòng IQC sinh từ phiếu RETURN gắn khách hàng dùng `partnerId` thay thế,
// loại trừ lẫn nhau (`chk_quality_inspections_supplier_partner_exclusive`). `confirmIqc` chặn
// (`E254`) disposition SORT/RETURN khi không có `supplierId`, nên
// `SupplierReturnsService.createFromIqcDisposition` luôn nhận `supplierId` khác null.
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

// `items` là left join: lô kiểm node COMPONENT (từ OS-IN) không trỏ item, đọc snapshot ghi trên
// chính dòng `quality_inspections` lúc tạo.
const inspectedItemCode = sql<string>`coalesce(${items.code}, ${qualityInspections.itemCode})`;
const inspectedItemName = sql<string>`coalesce(${items.name}, ${qualityInspections.itemName})`;

@Injectable()
export class IqcService {
  private static readonly MAX_EXPORT_ROWS = 10_000;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly filesService: FilesService,
    private readonly supplierReturnsService: SupplierReturnsService,
  ) {}

  async getIqcs(
    reqDto: GetIqcsReqDto,
  ): Promise<OffsetPaginatedDto<PageIqcResDto>> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;

    const where = and(
      eq(qualityInspections.inspectionType, QualityInspectionType.IQC),
      keyword
        ? unaccentILike(qualityInspections.inspectionNo, keyword)
        : undefined,
      reqDto.supplierId
        ? eq(qualityInspections.supplierId, reqDto.supplierId)
        : undefined,
      reqDto.partnerId
        ? eq(qualityInspections.partnerId, reqDto.partnerId)
        : undefined,
      reqDto.result
        ? eq(
            qualityInspections.decision,
            reqDto.result as string as QualityInspectionDecision,
          )
        : undefined,
      reqDto.disposition
        ? eq(qualityInspections.disposition, reqDto.disposition)
        : undefined,
      reqDto.status ? eq(qualityInspections.status, reqDto.status) : undefined,
    );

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
        .limit(reqDto.limit)
        .offset(reqDto.offset),
      this.db.select({ total: count() }).from(qualityInspections).where(where),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(
        PageIqcResDto,
        rows.map(({ unit, ...row }) => ({
          ...row,
          item: row.item ? { ...row.item, unit } : null,
        })),
        { excludeExtraneousValues: true },
      ),
      new OffsetPaginationDto(total, reqDto),
    );
  }

  /** Cắt im lặng ở `MAX_EXPORT_ROWS`, không báo lỗi khi vượt trần. Bộ lọc tách riêng khỏi
   * `getIqcs` dù trông giống nhau — hai route độc lập, sửa filter route nào chỉ route đó đổi. */
  async exportIqc(reqDto: ExportIqcReqDto): Promise<StreamableFile> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;

    const where = and(
      eq(qualityInspections.inspectionType, QualityInspectionType.IQC),
      keyword
        ? unaccentILike(qualityInspections.inspectionNo, keyword)
        : undefined,
      reqDto.supplierId
        ? eq(qualityInspections.supplierId, reqDto.supplierId)
        : undefined,
      reqDto.partnerId
        ? eq(qualityInspections.partnerId, reqDto.partnerId)
        : undefined,
      reqDto.result
        ? eq(
            qualityInspections.decision,
            reqDto.result as string as QualityInspectionDecision,
          )
        : undefined,
      reqDto.disposition
        ? eq(qualityInspections.disposition, reqDto.disposition)
        : undefined,
      reqDto.status ? eq(qualityInspections.status, reqDto.status) : undefined,
    );

    const rows = await this.db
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
      .limit(IqcService.MAX_EXPORT_ROWS);

    // Cột `disposition` gõ chung cho IQC và OQC; bộ lọc theo loại phiếu chỉ để lại giá trị của IQC.
    const buffer = await buildXlsxBuffer(
      'IQC',
      IQC_EXPORT_COLUMNS,
      rows as IqcExport[],
    );
    const fileName = `iqc-${getFileTimestamp()}.xlsx`;

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  async getIqcStats(): Promise<IqcStatsResDto> {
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

    return plainToInstance(IqcStatsResDto, row, {
      excludeExtraneousValues: true,
    });
  }

  /** `POST /iqc` cho phép gửi thẳng `result` (OQC thì luôn tạo `DRAFT` rồi mới `confirm`) — có
   * `result` thì tạo cả case row lẫn attempt #1 cùng lúc, thiếu `result` thì chỉ tạo case row
   * `NOT_INSPECTED` (chưa có lần kiểm nào). Route này không nhận bằng chứng, `sortOkQty`/
   * `sortNgQty` hay ghi chú quyết định. */
  async createIqc(reqDto: CreateIqcReqDto, userId: string): Promise<void> {
    await this.ensureSupplierExists(reqDto.supplierId);
    await this.ensureItemExists(reqDto.itemId);
    if (reqDto.inventoryReceiptId) {
      await this.ensureInventoryReceiptExists(reqDto.inventoryReceiptId);
    }
    if (reqDto.purchaseOrderId) {
      await this.ensurePurchaseOrderExists(reqDto.purchaseOrderId);
    }

    if (reqDto.disposition && reqDto.result !== IqcResult.FAIL) {
      throw new AppException(ErrorCode.E139, HttpStatus.BAD_REQUEST);
    }

    const status = this.resolveIqcStatus(reqDto.result, reqDto.disposition);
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
    } = reqDto;
    // `IqcResult` (PASS/FAIL) hẹp hơn enum cột `decision` (`quality_inspection_decision`); cùng giá
    // trị string nên ép kiểu tại điểm ghi, không thu hẹp cột schema theo route này.
    const decision = result as QualityInspectionDecision | undefined;
    // IQC của phiếu nhập phải khoá đúng dòng phiếu để phiếu trả NCC trừ đúng dòng; chỉ khoá được
    // khi vật tư xuất hiện đúng một dòng trong phiếu.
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
    const origin = {
      inventoryReceiptItemId:
        receiptItemsOfItem.length === 1 ? receiptItemsOfItem[0].id : null,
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

  /** Sinh phiếu IQC cho từng dòng phiếu nhập khi phiếu được xác nhận có yêu cầu QC — luôn `DRAFT`
   *  nên không sinh attempt nào. Mỗi phiếu IQC mang PO và dòng phiếu của chính dòng đó, vì một
   *  phiếu nhập có thể gộp nhiều PO. Gọi trong transaction của
   *  `InventoryReceiptsService.confirmInventoryReceipt`; xem `docs/CODEMAPS/inventory.md`. */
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

  /** Sinh 1 phiếu IQC cho MỖI dòng phiếu nhận gia công ngoài có `requiresIqc = true` (song sinh
   *  `createInspectionsFromReceipt`), gọi trong transaction của
   *  `OutsourcingReceiptsService.createOutsourcingReceipt`.
   *
   *  Rules:
   *  - **Không** gate `create`: hàng đã về nhà máy trước khi các dòng IQC này được kiểm (gia công
   *    ngoài không đụng `inventory_balances`).
   *  - Mỗi dòng neo thẳng vào công đoạn `OUTSOURCE` sinh ra nó (`productionJobOperationId`/
   *    `productionJobId`, denormalize từ dòng OS-OUT nguồn): đây là neo `getJobQcCoverage` dùng để
   *    gộp với OQC. Không suy qua `(outsourcingReceiptId, itemId)` vì một OS-IN có thể gộp nhiều
   *    Job cùng NCC.
   *
   *  Xem `docs/CODEMAPS/production.md`. */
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

  async getIqc(iqcId: string): Promise<IqcResDto> {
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
        sortOkQty: qualityInspections.sortOkQty,
        sortNgQty: qualityInspections.sortNgQty,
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

    return plainToInstance(
      IqcResDto,
      {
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
      },
      { excludeExtraneousValues: true },
    );
  }

  private async getLatestAttempt(qualityInspectionId: string) {
    return this.db.query.qualityInspectionResults.findFirst({
      where: { qualityInspectionId },
      orderBy: { attemptNo: 'desc' },
      with: { evidences: { with: { file: true } } },
    });
  }

  /** Quy tắc suy `status`, dùng chung cho tạo lẫn lưu kết quả QC; xem `docs/CODEMAPS/quality.md`. */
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

  /** Nút "Lưu" duy nhất của trang chi tiết IQC — gộp cả lưu kết quả QC lẫn chọn phương án xử lý
   * FAIL. Gọi lại được nhiều lần trừ khi dòng đã `IN_PROGRESS` (chờ trả NCC, `E159`) hoặc
   * `COMPLETED` (`E354`). Mỗi lần gọi sinh **1 dòng `quality_inspection_results` mới** (attempt,
   * append-only); `quality_inspections` chỉ giữ mirror của attempt mới nhất — nguồn mà mọi
   * gate/list/detail khác đọc. */
  async confirmIqc(
    iqcId: string,
    reqDto: ConfirmIqcReqDto,
    userId: string,
  ): Promise<void> {
    const inspection = await this.ensureIqcSavable(iqcId);

    if (reqDto.disposition && reqDto.result !== IqcResult.FAIL) {
      throw new AppException(ErrorCode.E139, HttpStatus.BAD_REQUEST);
    }
    this.validateDecision(reqDto, inspection.quantity);

    await this.filesService.linkFiles([
      ...(reqDto.qcEvidenceFileIds ?? []),
      ...(reqDto.dispositionEvidenceFileIds ?? []),
    ]);

    const status = this.resolveIqcStatus(reqDto.result, reqDto.disposition);

    // Disposition SORT/RETURN tự sinh phiếu trả NCC (`createFromIqcDisposition`, đòi `supplierId`
    // khác null) — dòng sinh từ phiếu RETURN gắn khách hàng không có NCC nào để trả, và chưa có
    // phương án trả-lại-khách.
    if (status === IqcStatus.WAITING_RETURN && !inspection.supplierId) {
      throw new AppException(ErrorCode.E254, HttpStatus.BAD_REQUEST);
    }

    const isPass = reqDto.result === IqcResult.PASS;
    const inspectionDate = reqDto.inspectionDate ?? inspection.requestedAt;
    const disposition = reqDto.disposition ?? null;
    const dispositionNote = isPass ? null : (reqDto.dispositionNote ?? null);
    const isSort = disposition === IqcDisposition.SORT;
    const sortOkQty = isSort ? (reqDto.sortOkQty ?? null) : null;
    const sortNgQty = isSort ? (reqDto.sortNgQty ?? null) : null;

    // Phần quyết định QC của lần confirm này — ghi y hệt vào cả dòng attempt mới lẫn mirror trên
    // `quality_inspections`, viết một lần để hai bên không lệch nhau.
    const decision = {
      decision: reqDto.result as string as QualityInspectionDecision,
      decisionNote: reqDto.resultNote ?? null,
      disposition,
      dispositionNote,
      sortOkQty,
      sortNgQty,
    };

    const returnTarget =
      status === IqcStatus.WAITING_RETURN
        ? { quantity: this.resolveReturnQuantity(inspection, reqDto) }
        : null;

    await this.db.transaction(async (tx) => {
      // Khoá case row để cấp `attemptNo` tuần tự và đọc đúng `startedAt`/`approvedAt` hiện hành.
      // Không có lock, hai lần confirm song song có thể tính trùng `attemptNo` (unique index
      // `uq_quality_inspection_results_inspection_attempt` chỉ biến đua thành lỗi) hoặc cùng nghĩ
      // mình là "lần confirm đầu tiên".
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

      const attemptNo = locked.attemptCount + 1;

      // Bỏ trống (`undefined`) = Drizzle giữ nguyên cột: người/lúc confirm chỉ ghi ở lần đầu,
      // người/lúc chốt phương án chỉ ghi ở lần chốt đầu — nhưng xoá hẳn nếu lần này không còn
      // phương án nào.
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

      // Công đoạn `OUTSOURCE` neo IQC vào `productionJobId` (`getJobQcCoverage` gộp chung IQC/OQC):
      // dòng IQC này có thể là dòng QC cuối cùng đóng Job, không chỉ OQC.
      if (status === IqcStatus.COMPLETED && inspection.productionJobId) {
        await closeJobIfQcCovered(tx, inspection.productionJobId, userId);
      }

      await linkQcFiles(
        tx,
        attempt.id,
        QualityEvidenceKind.QC_EVIDENCE,
        reqDto.qcEvidenceFileIds ?? [],
      );
      await linkQcFiles(
        tx,
        attempt.id,
        QualityEvidenceKind.DISPOSITION_EVIDENCE,
        isPass ? [] : (reqDto.dispositionEvidenceFileIds ?? []),
      );

      // Chỉ `confirmIqc` sinh phiếu trả NCC. Sang WAITING_RETURN (IN_PROGRESS ở DB) là khoá mọi lần
      // confirm sau (E159), nên không cần guard chống tạo phiếu trả trùng. `returnTarget` khác null
      // chỉ khi `status = WAITING_RETURN`, guard E254 ở trên đã đảm bảo `supplierId` khác null.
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
        // `supplier_returns.outsourcingReceiptId` là FK riêng của bảng đó (không thuộc origin
        // polymorphic của QC); dòng IQC sinh từ OS-IN chỉ giữ `outsourcingReceiptItemId` qua
        // `originId`, nên phải tra ngược `outsourcingReceiptId`.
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

      // IQC sinh từ OS-IN: lần confirm này có thể vừa xong IQC treo cuối cùng của OS-OUT nguồn
      // (WAITING_QC → COMPLETED) hoặc vẫn còn treo; gọi vô điều kiện để
      // `recomputeOutsourcingOrderStatus` tự quyết theo dữ liệu thật.
      if (
        inspection.originType ===
        QualityInspectionOriginType.OUTSOURCING_RECEIPT_ITEM
      ) {
        const [orderItem] = await tx
          .select({
            outsourcingOrderId: outsourcingOrderItems.outsourcingOrderId,
          })
          .from(outsourcingReceiptItems)
          .innerJoin(
            outsourcingOrderItems,
            eq(
              outsourcingOrderItems.id,
              outsourcingReceiptItems.outsourcingOrderItemId,
            ),
          )
          .where(eq(outsourcingReceiptItems.id, inspection.originId!));

        if (orderItem) {
          await recomputeOutsourcingOrderStatus(
            tx,
            orderItem.outsourcingOrderId,
          );
        }
      }

      await syncReceiptIqcStatus(tx, inspection);
    });
  }

  /** SL OK/NG chỉ hợp lệ khi `disposition = SORT` (E161/E162), và khi đó phải cộng đúng `quantity`
   *  của dòng IQC (E160, so bằng số nguyên đã scale — cả 3 giá trị đều `numeric`, cộng float thô
   *  không an toàn bằng). `result`/`disposition` QC toàn quyền chọn, không validate chéo ở đây. */
  private validateDecision(reqDto: ConfirmIqcReqDto, quantity: number): void {
    const hasSplit = reqDto.sortOkQty != null || reqDto.sortNgQty != null;

    if (reqDto.disposition !== IqcDisposition.SORT) {
      if (hasSplit) {
        throw new AppException(ErrorCode.E161, HttpStatus.BAD_REQUEST);
      }
      return;
    }

    if (reqDto.sortOkQty == null || reqDto.sortNgQty == null) {
      throw new AppException(ErrorCode.E162, HttpStatus.BAD_REQUEST);
    }

    const sortedQuantity = reqDto.sortOkQty + reqDto.sortNgQty;
    if (roundDecimal(sortedQuantity) !== roundDecimal(quantity)) {
      throw new AppException(ErrorCode.E160, HttpStatus.BAD_REQUEST);
    }
  }

  /** `RETURN` trả cả lô (`quantity`); `SORT` chỉ trả phần NG đã tách — `validateDecision` đã đảm
   *  bảo `sortNgQty` có giá trị và cộng đúng `quantity` khi tới được đây. */
  private resolveReturnQuantity(
    inspection: { quantity: number },
    reqDto: ConfirmIqcReqDto,
  ): number {
    if (
      reqDto.disposition === IqcDisposition.SORT &&
      reqDto.sortNgQty != null
    ) {
      return reqDto.sortNgQty;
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

  /** Đường gỡ cho phiếu tạo nhầm — chỉ xoá được khi còn `NOT_INSPECTED` (DRAFT, chưa từng
   * `confirm`, nên chưa có attempt nào để mồ côi). Cùng khuôn `OqcService.deleteOqc` nhưng mã lỗi
   * riêng `E206`. */
  async deleteIqc(iqcId: string): Promise<void> {
    const inspection = await this.db.query.qualityInspections.findFirst({
      columns: { status: true, originType: true, originId: true },
      where: { inspectionType: QualityInspectionType.IQC, id: iqcId },
    });

    if (!inspection) {
      throw new AppException(ErrorCode.E138, HttpStatus.NOT_FOUND);
    }
    if (inspection.status !== QualityInspectionStatus.DRAFT) {
      throw new AppException(ErrorCode.E206, HttpStatus.CONFLICT);
    }

    await this.db.transaction(async (tx) => {
      await tx
        .delete(qualityInspections)
        .where(eq(qualityInspections.id, iqcId));

      await syncReceiptIqcStatus(tx, inspection);
    });
  }

  /** Sửa lại ngày kiểm sau khi đã confirm — không đụng `result` (khoá cứng sau confirm). Chỉ sửa
   * `quality_inspections`, không sinh attempt mới vì đây không phải một lần kiểm. */
  async updateIqc(iqcId: string, reqDto: UpdateIqcReqDto): Promise<void> {
    await this.ensureIqcConfirmed(iqcId);

    const fieldsToUpdate = { requestedAt: reqDto.inspectionDate };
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

  /** Cấp `quantity` mã liên tiếp trong năm của `inspectionDate` — dùng cho hai hàm
   * `createInspectionsFrom*` (N phiếu mỗi lượt). */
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
