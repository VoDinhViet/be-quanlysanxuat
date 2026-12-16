import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNull,
  or,
} from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { roundDecimal } from '../../common/utils/decimal.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import type { ErrorDetailDto } from '../../common/dto/error-detail.dto.js';
import {
  buildXlsxBuffer,
  readXlsxRows,
  XLSX_MIME,
} from '../../common/utils/excel.js';
import { extractPostgresError } from '../../common/utils/postgres-error.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { getFileTimestamp } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  bomItems,
  ItemSelect,
  bomOperations,
  boms,
  BomType,
  businessPartners,
  files,
  inventoryIssueItems,
  inventoryReceiptItems,
  itemCategories,
  itemFiles,
  ItemOperationLogAction,
  itemOperationLogs,
  items,
  ItemStatus,
  ItemType,
  operations,
  orderItems,
  orders,
  productionJobs,
  productionOrderItems,
  productionOrders,
  purchaseRequestItems,
  routingOperations,
  suppliers,
  units,
  users,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { buildItemOperationLog } from '../boms/item-operation-log.js';
import { FilesService } from '../files/files.service.js';
import { getOnHandQuantityByItemId } from '../inventory/item-stock.query.js';
import { CopyItemReqDto } from './dto/copy-item.req.dto.js';
import { CreateItemReqDto } from './dto/create-item.req.dto.js';
import { ExportItemsReqDto } from './dto/export-items.req.dto.js';
import { GetItemIssuesReqDto } from './dto/get-item-issues.req.dto.js';
import { GetItemOptionsReqDto } from './dto/get-item-options.req.dto.js';
import { GetItemsReqDto } from './dto/get-items.req.dto.js';
import { ItemIssueResDto } from './dto/item-issue.res.dto.js';
import { ItemOptionResDto } from './dto/item-option.res.dto.js';
import { ItemResDto } from './dto/item.res.dto.js';
import { PageItemResDto } from './dto/page-item.res.dto.js';
import { UpdateItemReqDto } from './dto/update-item.req.dto.js';
import type { ItemCopyIdentity } from './types/item-copy-identity.type.js';
import type { ItemBomStructure } from './types/item-bom-structure.type.js';
import { ITEM_EXPORT_COLUMNS } from './items.export.js';
import {
  hasMatchingImportHeader,
  ITEM_IMPORT_FIELDS,
  ITEM_IMPORT_MAX_ROWS,
  ITEM_IMPORT_TEMPLATE_DOWNLOAD_NAME,
  ITEM_IMPORT_TEMPLATE_FILE,
  parseImportRows,
} from './items.import.js';

@Injectable()
export class ItemsService {
  private static readonly MAX_EXPORT_ROWS = 10_000;
  private static readonly DEFAULT_REVISION = 'R01';

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly filesService: FilesService,
  ) {}

  async getItems(
    reqDto: GetItemsReqDto,
  ): Promise<OffsetPaginatedDto<PageItemResDto>> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
    const filtersOf = (table: typeof items) =>
      and(
        isNull(table.deletedAt),
        keyword
          ? or(
              unaccentILike(table.code, keyword),
              unaccentILike(table.revision, keyword),
              unaccentILike(table.name, keyword),
            )
          : undefined,
        reqDto.type?.length ? inArray(table.type, reqDto.type) : undefined,
        reqDto.partnerId ? eq(table.partnerId, reqDto.partnerId) : undefined,
        reqDto.supplierId ? eq(table.supplierId, reqDto.supplierId) : undefined,
        reqDto.itemCategoryId
          ? eq(table.itemCategoryId, reqDto.itemCategoryId)
          : undefined,
        reqDto.status ? eq(table.status, reqDto.status) : undefined,
      );

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.items.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: reqDto.limit,
        offset: reqDto.offset,
        orderBy: { createdAt: 'desc' },
        with: {
          partner: true,
          unit: true,
          supplier: true,
          itemCategory: true,
          creatorBy: true,
          imageFile: true,
        },
      }),
      this.db.select({ total: count() }).from(items).where(filtersOf(items)),
    ]);

    const onHandByItemId = reqDto.withOnHand
      ? await getOnHandQuantityByItemId(
          this.db,
          entities.map((entity) => entity.id),
        )
      : undefined;
    const pageItems = onHandByItemId
      ? entities.map((entity) => ({
          ...entity,
          onHand: onHandByItemId.get(entity.id) ?? 0,
        }))
      : entities;

    return new OffsetPaginatedDto(
      plainToInstance(PageItemResDto, pageItems, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, reqDto),
    );
  }

  /** Cắt im lặng ở `MAX_EXPORT_ROWS`, không báo lỗi khi vượt trần. Bộ lọc tách riêng khỏi
   * `getItems` dù trông giống nhau — hai route độc lập, sửa filter route nào chỉ route đó đổi. */
  async exportItems(reqDto: ExportItemsReqDto): Promise<StreamableFile> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
    const where = and(
      isNull(items.deletedAt),
      keyword
        ? or(
            unaccentILike(items.code, keyword),
            unaccentILike(items.revision, keyword),
            unaccentILike(items.name, keyword),
          )
        : undefined,
      reqDto.type?.length ? inArray(items.type, reqDto.type) : undefined,
      reqDto.partnerId ? eq(items.partnerId, reqDto.partnerId) : undefined,
      reqDto.supplierId ? eq(items.supplierId, reqDto.supplierId) : undefined,
      reqDto.itemCategoryId
        ? eq(items.itemCategoryId, reqDto.itemCategoryId)
        : undefined,
      reqDto.status ? eq(items.status, reqDto.status) : undefined,
    );

    const rows = await this.db
      .select({
        code: items.code,
        revision: items.revision,
        name: items.name,
        type: items.type,
        status: items.status,
        unitName: units.name,
        partnerName: businessPartners.name,
        supplierName: suppliers.name,
        itemCategoryName: itemCategories.name,
        minStock: items.minStock,
        vatPercent: items.vatPercent,
        supplyGrade: items.supplyGrade,
        technicalStandard: items.technicalStandard,
        dimensions: items.dimensions,
        specificWeight: items.specificWeight,
        colorSurface: items.colorSurface,
        origin: items.origin,
        leadTime: items.leadTime,
        description: items.description,
        note: items.note,
        creatorName: users.fullName,
        createdAt: items.createdAt,
      })
      .from(items)
      .innerJoin(units, eq(units.id, items.unitId))
      .leftJoin(businessPartners, eq(businessPartners.id, items.partnerId))
      .leftJoin(suppliers, eq(suppliers.id, items.supplierId))
      .leftJoin(itemCategories, eq(itemCategories.id, items.itemCategoryId))
      .leftJoin(users, eq(users.id, items.createdBy))
      .where(where)
      .orderBy(desc(items.createdAt))
      .limit(ItemsService.MAX_EXPORT_ROWS);

    const buffer = await buildXlsxBuffer('Hàng hoá', ITEM_EXPORT_COLUMNS, rows);
    const fileName = `hang-hoa-${getFileTimestamp()}.xlsx`;

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${fileName}"`,
    });
  }

  async getItemOptions(
    reqDto: GetItemOptionsReqDto,
  ): Promise<ItemOptionResDto[]> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;

    const entities = await this.db.query.items.findMany({
      where: {
        deletedAt: { isNull: true },
        status: ItemStatus.ACTIVE,
        RAW: (table) =>
          keyword
            ? (or(
                unaccentILike(table.code, keyword),
                unaccentILike(table.revision, keyword),
                unaccentILike(table.name, keyword),
              ) ?? EmptyFilter)
            : EmptyFilter,
        type: reqDto.type || EmptyFilter,
      },
      // Alphabetical, because this list is rendered straight into a dropdown.
      orderBy: { name: 'asc' },
      // Trần cứng: `items` là dữ liệu người dùng tự tạo (thêm cả nhân bản qua `POST /:id/copy`),
      // không phải catalogue nhỏ cố định như units/countries.
      limit: 100,
    });

    return plainToInstance(ItemOptionResDto, entities, {
      excludeExtraneousValues: true,
    });
  }

  async getItem(itemId: string): Promise<ItemResDto> {
    const item = await this.db.query.items.findFirst({
      where: { id: itemId, deletedAt: { isNull: true } },
      with: {
        partner: true,
        unit: true,
        supplier: true,
        itemCategory: true,
        creatorBy: true,
        imageFile: true,
        clonedFrom: true,
        files: { with: { file: true } },
      },
    });

    if (!item) {
      throw new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND);
    }

    return plainToInstance(ItemResDto, item, {
      excludeExtraneousValues: true,
    });
  }

  async createItem(reqDto: CreateItemReqDto, userId: string): Promise<void> {
    const type = reqDto.type ?? ItemType.FG;

    // Mã vật tư do người dùng tự đặt; chỉ FG mới tự sinh `SPxxxx` khi bỏ trống.
    if (type === ItemType.SUPPLY && !reqDto.code) {
      throw new AppException(ErrorCode.E276, HttpStatus.BAD_REQUEST);
    }

    if (reqDto.code) {
      await this.validateCodeRevisionUniqueness(
        reqDto.code,
        reqDto.revision ?? ItemsService.DEFAULT_REVISION,
      );
    }

    if (type === ItemType.FG && !reqDto.partnerId) {
      throw new AppException(ErrorCode.E295, HttpStatus.UNPROCESSABLE_ENTITY);
    }

    await this.ensureUnitExists(reqDto.unitId);
    if (reqDto.partnerId) {
      await this.ensureBusinessPartnerExists(reqDto.partnerId);
    }
    if (reqDto.supplierId) {
      await this.ensureSupplierExists(reqDto.supplierId);
    }
    if (reqDto.itemCategoryId) {
      await this.ensureItemCategoryExists(reqDto.itemCategoryId);
    }
    await this.linkSuppliedFiles(reqDto);

    // `fileIds` sống ở bảng riêng `item_files` — tách khỏi phần spread thẳng vào `items`.
    const { fileIds, ...itemFields } = reqDto;

    try {
      await this.db.transaction(async (tx) => {
        // Chỉ FG tự sinh mã `SPxxxx`; vật tư luôn do người dùng nhập (`E276` nếu thiếu).
        const code =
          reqDto.code ?? (await generateDocumentCode(tx, DocumentType.ITEM_FG));

        // `type`/`status`/`minStock` đều có default ở cột schema, bỏ trống là DB tự điền.
        const [item] = await tx
          .insert(items)
          .values({
            ...itemFields,
            code,
            createdBy: userId,
          })
          .returning({ id: items.id });

        if (fileIds?.length) {
          await this.replaceFiles(tx, item.id, fileIds);
        }
      });
    } catch (error) {
      // Mã client tự gửi vẫn còn TOCTOU giữa `validateCodeUniqueness` và `INSERT` — bắt ở đây
      // thay vì để lỗi Postgres thô 500 lọt ra ngoài.
      if (extractPostgresError(error)?.code === '23505') {
        throw new AppException(ErrorCode.E008, HttpStatus.CONFLICT);
      }
      throw error;
    }
  }

  /** File mẫu lưu sẵn trong repo (`templates/`), không sinh lại mỗi lần gọi. */
  async downloadImportTemplate(): Promise<StreamableFile> {
    const buffer = await readFile(
      join(import.meta.dirname, 'templates', ITEM_IMPORT_TEMPLATE_FILE),
    );

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="${ITEM_IMPORT_TEMPLATE_DOWNLOAD_NAME}"`,
    });
  }

  /** Nhập vật tư (SUPPLY) từ Excel — tất cả hoặc không: gom lỗi mọi dòng, chỉ ghi khi sạch lỗi. */
  async importItems(file: Express.Multer.File, userId: string): Promise<void> {
    const rows = await this.readImportRows(file);
    const { parsed, errors } = parseImportRows(rows);

    const [unitRows, supplierRows, partnerRows, itemCategoryRefs] =
      await Promise.all([
        this.db.select({ id: units.id, code: units.code }).from(units),
        this.db
          .select({ id: suppliers.id, code: suppliers.code })
          .from(suppliers)
          .where(isNull(suppliers.deletedAt)),
        this.db
          .select({ id: businessPartners.id, code: businessPartners.code })
          .from(businessPartners)
          .where(isNull(businessPartners.deletedAt)),
        this.db
          .select({ id: itemCategories.id, code: itemCategories.code })
          .from(itemCategories),
      ]);
    const unitIdByCode = new Map(unitRows.map((row) => [row.code, row.id]));
    const supplierIdByCode = new Map(
      supplierRows.map((row) => [row.code, row.id]),
    );
    const partnerIdByCode = new Map(
      partnerRows.map((row) => [row.code, row.id]),
    );
    const itemCategoryIdByCode = new Map(
      itemCategoryRefs.map((itemCategory) => [
        itemCategory.code,
        itemCategory.id,
      ]),
    );

    const existingRows = await this.db
      .select({ code: items.code, revision: items.revision })
      .from(items)
      .where(
        and(
          isNull(items.deletedAt),
          inArray(
            items.code,
            parsed.map((row) => row.code),
          ),
        ),
      );
    const existingKeys = new Set(
      existingRows.map((row) => `${row.code}\u0000${row.revision}`),
    );

    const seenRowByKey = new Map<string, number>();
    const values: (typeof items.$inferInsert)[] = [];
    const addError = (
      rowNumber: number,
      header: string,
      code: string,
      message: string,
    ) =>
      errors.push({ property: `Dòng ${rowNumber} - ${header}`, code, message });

    for (const row of parsed) {
      const unitId = unitIdByCode.get(row.unitCode);
      const supplierId = row.supplierCode
        ? supplierIdByCode.get(row.supplierCode)
        : undefined;
      const partnerId = row.partnerCode
        ? partnerIdByCode.get(row.partnerCode)
        : undefined;
      const itemCategoryId = row.itemCategoryCode
        ? itemCategoryIdByCode.get(row.itemCategoryCode)
        : undefined;
      let rowValid = true;

      if (!unitId) {
        rowValid = false;
        addError(row.rowNumber, 'Mã đơn vị tính', 'not_found', 'Không tồn tại');
      }
      if (row.supplierCode && !supplierId) {
        rowValid = false;
        addError(
          row.rowNumber,
          'Mã nhà cung cấp',
          'not_found',
          'Không tồn tại',
        );
      }
      if (row.partnerCode && !partnerId) {
        rowValid = false;
        addError(row.rowNumber, 'Mã khách hàng', 'not_found', 'Không tồn tại');
      }
      if (row.itemCategoryCode && !itemCategoryId) {
        rowValid = false;
        addError(row.rowNumber, 'Mã nhóm vật tư', 'not_found', 'Không tồn tại');
      }

      const key = `${row.code}\u0000${row.revision ?? ItemsService.DEFAULT_REVISION}`;
      const firstRow = seenRowByKey.get(key);
      if (existingKeys.has(key)) {
        rowValid = false;
        addError(
          row.rowNumber,
          'Mã vật tư',
          'duplicate',
          'Mã vật tư và phiên bản đã tồn tại trong hệ thống',
        );
      } else if (firstRow !== undefined) {
        rowValid = false;
        addError(
          row.rowNumber,
          'Mã vật tư',
          'duplicate',
          `Trùng mã vật tư và phiên bản với dòng ${firstRow}`,
        );
      } else {
        seenRowByKey.set(key, row.rowNumber);
      }

      if (!rowValid || !unitId) continue;

      // `status`/`minStock`/`revision` bỏ trống thì DB tự điền default ở cột.
      values.push({
        code: row.code,
        revision: row.revision,
        name: row.name,
        type: ItemType.SUPPLY,
        unitId,
        supplierId,
        partnerId,
        itemCategoryId,
        minStock: row.minStock,
        specificWeight: row.specificWeight,
        supplyGrade: row.supplyGrade,
        technicalStandard: row.technicalStandard,
        dimensions: row.dimensions,
        colorSurface: row.colorSurface,
        origin: row.origin,
        leadTime: row.leadTime,
        description: row.description,
        note: row.note,
        vatPercent: row.vatPercent,
        createdBy: userId,
      });
    }

    if (errors.length > 0) {
      throw new AppException(
        ErrorCode.E292,
        HttpStatus.UNPROCESSABLE_ENTITY,
        `File có ${errors.length} lỗi, chưa có vật tư nào được nhập`,
        this.sortImportErrors(errors),
      );
    }

    try {
      await this.db.insert(items).values(values);
    } catch (error) {
      // Race với `POST /items` cùng lúc giữa lần kiểm trùng và `INSERT`.
      if (extractPostgresError(error)?.code === '23505') {
        throw new AppException(ErrorCode.E008, HttpStatus.CONFLICT);
      }
      throw error;
    }
  }

  private async readImportRows(file: Express.Multer.File) {
    const invalid = (message: string) =>
      new AppException(ErrorCode.E291, HttpStatus.BAD_REQUEST, message);

    if (!file) throw invalid('Thiếu file Excel');
    if (file.mimetype !== XLSX_MIME) {
      throw invalid('Chỉ nhận file Excel .xlsx');
    }

    let rows: Awaited<ReturnType<typeof readXlsxRows>>;
    try {
      rows = await readXlsxRows(file.buffer, ITEM_IMPORT_FIELDS.length);
    } catch {
      throw invalid('Không đọc được file Excel');
    }

    const [header, ...dataRows] = rows;
    if (!header || !hasMatchingImportHeader(header.cells)) {
      throw invalid('Tiêu đề cột không khớp file mẫu, hãy tải lại file mẫu');
    }
    if (dataRows.length === 0) throw invalid('File không có dòng dữ liệu');
    if (dataRows.length > ITEM_IMPORT_MAX_ROWS) {
      throw invalid(`Tối đa ${ITEM_IMPORT_MAX_ROWS} dòng mỗi lần nhập`);
    }

    return dataRows;
  }

  private sortImportErrors(errors: ErrorDetailDto[]): ErrorDetailDto[] {
    const rowOf = (detail: ErrorDetailDto) =>
      Number(/^Dòng (\d+)/.exec(detail.property)?.[1] ?? 0);

    return [...errors].sort((a, b) => rowOf(a) - rowOf(b));
  }

  async updateItem(itemId: string, reqDto: UpdateItemReqDto): Promise<void> {
    const existing = await this.ensureItemExists(itemId);

    if (reqDto.code !== undefined || reqDto.revision !== undefined) {
      await this.validateCodeRevisionUniqueness(
        reqDto.code ?? existing.code,
        reqDto.revision ?? existing.revision,
        itemId,
      );
    }
    if (reqDto.unitId) {
      await this.ensureUnitExists(reqDto.unitId);
    }
    if (reqDto.partnerId) {
      await this.ensureBusinessPartnerExists(reqDto.partnerId);
    }
    if (reqDto.supplierId) {
      await this.ensureSupplierExists(reqDto.supplierId);
    }
    if (reqDto.itemCategoryId) {
      await this.ensureItemCategoryExists(reqDto.itemCategoryId);
    }
    const changesCodeOrUnit =
      (reqDto.code !== undefined && reqDto.code !== existing.code) ||
      (reqDto.unitId !== undefined && reqDto.unitId !== existing.unitId);
    if (changesCodeOrUnit) {
      await this.ensureItemNotInUse(itemId);
      await this.ensureItemHasNoStockDocuments(itemId);
    }
    await this.linkSuppliedFiles(reqDto);

    const { fileIds, ...itemFields } = reqDto;

    try {
      await this.db.transaction(async (tx) => {
        // `updated_at` is bumped by the column's own `$onUpdate`. Skip the `UPDATE` entirely when a
        // request only sends `fileIds` — `UpdateItemReqDto`'s declared-but-unset fields still show
        // up as own keys (`undefined`) at runtime, so `Object.keys` alone can't tell "nothing sent"
        // from "every other field sent"; checking for a defined value avoids drizzle's "No values
        // to set".
        if (Object.values(itemFields).some((value) => value !== undefined)) {
          await tx.update(items).set(itemFields).where(eq(items.id, itemId));
        }

        if (fileIds) {
          await this.replaceFiles(tx, itemId, fileIds);
        }
      });
    } catch (error) {
      // Cùng backstop TOCTOU với `createItem` — trùng cặp `(code, revision)` sinh ra giữa lúc
      // kiểm tra và lúc `UPDATE` thật sự chạy.
      if (extractPostgresError(error)?.code === '23505') {
        throw new AppException(ErrorCode.E008, HttpStatus.CONFLICT);
      }
      throw error;
    }
  }

  async deleteItem(itemId: string): Promise<void> {
    await this.ensureItemExists(itemId);
    await this.ensureItemNotInUse(itemId);

    await this.db
      .update(items)
      .set({ deletedAt: new Date() })
      .where(eq(items.id, itemId));
  }

  /** Mã và đơn vị tính không đổi được khi vật tư đã nằm trong phiếu nhập, phiếu xuất hoặc đề xuất
   * mua (kéo theo PO, IQC và tồn kho): số lượng cũ sẽ đổi nghĩa theo đơn vị mới (`E255`). */
  private async ensureItemHasNoStockDocuments(itemId: string): Promise<void> {
    const [receiptLine, issueLine, purchaseRequestLine] = await Promise.all([
      this.db
        .select({ id: inventoryReceiptItems.id })
        .from(inventoryReceiptItems)
        .where(eq(inventoryReceiptItems.itemId, itemId))
        .limit(1),
      this.db
        .select({ id: inventoryIssueItems.id })
        .from(inventoryIssueItems)
        .where(eq(inventoryIssueItems.itemId, itemId))
        .limit(1),
      this.db
        .select({ id: purchaseRequestItems.id })
        .from(purchaseRequestItems)
        .where(eq(purchaseRequestItems.itemId, itemId))
        .limit(1),
    ]);

    if (receiptLine.length || issueLine.length || purchaseRequestLine.length) {
      throw new AppException(ErrorCode.E255, HttpStatus.CONFLICT);
    }
  }

  /**
   * Chặn xoá khi item còn nằm trong Đơn hàng, Lệnh sản xuất hoặc Job, và trả mã các chứng từ đang
   * chặn để người dùng biết phải gỡ chứng từ nào.
   *
   * Rules:
   * - Đơn hàng đã xoá mềm không chặn; đơn đã huỷ vẫn chặn. LSX và Job không có xoá mềm nên luôn chặn.
   * - Không chặn theo BOM: xoá mềm item không phá cấu trúc BOM của item khác.
   * - Mỗi loại chỉ lấy `maxCodesPerKind` mã để thông báo lỗi không quá dài.
   */
  private async ensureItemNotInUse(itemId: string): Promise<void> {
    const maxCodesPerKind = 5;
    const [blockingOrders, blockingProductionOrders, blockingProductionJobs] =
      await Promise.all([
        this.db
          .selectDistinct({ code: orders.code })
          .from(orderItems)
          .innerJoin(orders, eq(orders.id, orderItems.orderId))
          .where(and(eq(orderItems.itemId, itemId), isNull(orders.deletedAt)))
          .limit(maxCodesPerKind),
        this.db
          .selectDistinct({ code: productionOrders.code })
          .from(productionOrderItems)
          .innerJoin(
            productionOrders,
            eq(productionOrders.id, productionOrderItems.productionOrderId),
          )
          .where(eq(productionOrderItems.itemId, itemId))
          .limit(maxCodesPerKind),
        this.db
          .select({ code: productionJobs.code })
          .from(productionJobs)
          .where(eq(productionJobs.itemId, itemId))
          .limit(maxCodesPerKind),
      ]);

    const details: ErrorDetailDto[] = [
      { property: 'orders', documents: blockingOrders },
      { property: 'productionOrders', documents: blockingProductionOrders },
      { property: 'productionJobs', documents: blockingProductionJobs },
    ]
      .filter(({ documents }) => documents.length > 0)
      .map(({ property, documents }) => ({
        property,
        code: ErrorCode.E255,
        message: documents.map((document) => document.code).join(', '),
      }));

    if (details.length > 0) {
      throw new AppException(
        ErrorCode.E255,
        HttpStatus.CONFLICT,
        undefined,
        details,
      );
    }
  }

  /**
   * Validates every file id the request carries and marks them linked, so the orphan sweeper
   * leaves them alone. Runs **before** the transaction on purpose — see `FilesService.linkFiles`.
   */
  private async linkSuppliedFiles(
    reqDto: CreateItemReqDto | UpdateItemReqDto,
  ): Promise<void> {
    const fileIds = [reqDto.imageFileId, ...(reqDto.fileIds ?? [])].filter(
      (id): id is string => Boolean(id),
    );

    await this.filesService.linkFiles(fileIds);
  }

  /** Replace-all. `tx` is required so a caller cannot accidentally write outside the transaction. */
  private async replaceFiles(
    tx: DbTransaction,
    itemId: string,
    fileIds: string[],
  ): Promise<void> {
    await tx.delete(itemFiles).where(eq(itemFiles.itemId, itemId));

    if (fileIds.length) {
      await tx
        .insert(itemFiles)
        .values(fileIds.map((fileId) => ({ itemId, fileId })));
    }
  }

  /** "Thành phần vật tư" — báo cáo phái sinh chỉ-đọc, KHÁC `getBom` (cây thật, `quantity` thô so
   * cha trực tiếp): ở đây `requiredQty` là định mức đã nổ cấp (nhân luỹ kế qua chuỗi node cha, seed
   * = 1 tại gốc) và gộp theo `itemId` — cùng tên, cùng khái niệm với
   * `ProductionJobIssueResDto.requiredQty` (seed = SL Job), xem "Chuẩn nổ cấp BOM" ở
   * `docs/CODEMAPS/product-structure.md`. Cây BOM nhỏ nên dựng multiplier + gộp trong bộ nhớ (cùng
   * tiền lệ `copyBomTree`), phân trang cũng áp trên mảng đã gộp — không còn phân trang bằng SQL
   * trên `bom_items`. */
  async getItemIssues(
    itemId: string,
    reqDto: GetItemIssuesReqDto,
  ): Promise<OffsetPaginatedDto<ItemIssueResDto>> {
    await this.ensureItemExists(itemId);

    const [bom] = await this.db
      .select({ id: boms.id })
      .from(boms)
      .where(eq(boms.itemId, itemId))
      .limit(1);

    if (!bom) {
      return new OffsetPaginatedDto([], new OffsetPaginationDto(0, reqDto));
    }

    const tree = await this.db
      .select({
        id: bomItems.id,
        parentId: bomItems.parentId,
        itemId: bomItems.itemId,
        quantity: bomItems.quantity,
        type: bomItems.type,
      })
      .from(bomItems)
      .where(and(eq(bomItems.bomId, bom.id), isNull(bomItems.deletedAt)))
      .orderBy(asc(bomItems.level), asc(bomItems.sortOrder));

    // multiplier[node] = multiplier[cha] × quantity node, gốc (parentId null) = 1 × quantity —
    // đi từ gốc xuống đúng N tầng COMPONENT rồi dừng ở SUPPLY, không cần xử lý SUPPLY có con (bất biến `E052`).
    // Làm tròn scale 6 ngay mỗi bước nhân (không chỉ lúc gộp cuối) — khác `createJobBomItems`/
    // `createJobIssues` phía Job, số ở đây không đi qua cột `numeric(18,6)` nào để Postgres tự làm
    // tròn hộ giữa các cấp, nên tự làm tròn để tránh rác dấu phẩy động lọt ra JSON (cùng idiom
    // `IqcService.validateDecision`'s `scale`).
    const multiplierById = new Map<string, number>();
    const totalByItemId = new Map<string, number>();

    for (const node of tree) {
      const parentMultiplier = node.parentId
        ? multiplierById.get(node.parentId)!
        : 1;
      const multiplier = roundDecimal(parentMultiplier * node.quantity, 6);
      multiplierById.set(node.id, multiplier);

      if (node.type === BomType.SUPPLY) {
        // Lá SUPPLY luôn trỏ item (`chk_bom_items_node_shape`).
        const supplyItemId = node.itemId!;
        const total = roundDecimal(
          (totalByItemId.get(supplyItemId) ?? 0) + multiplier,
          6,
        );
        totalByItemId.set(supplyItemId, total);
      }
    }

    if (!totalByItemId.size) {
      return new OffsetPaginatedDto([], new OffsetPaginationDto(0, reqDto));
    }

    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
    const itemRows = await this.db
      .select({
        itemId: items.id,
        code: items.code,
        revision: items.revision,
        name: items.name,
        unit: getTableColumns(units),
        image: getTableColumns(files),
      })
      .from(items)
      .innerJoin(units, eq(items.unitId, units.id))
      .leftJoin(files, eq(items.imageFileId, files.id))
      .where(
        and(
          inArray(items.id, [...totalByItemId.keys()]),
          keyword
            ? or(
                unaccentILike(items.code, keyword),
                unaccentILike(items.revision, keyword),
                unaccentILike(items.name, keyword),
              )
            : undefined,
        ),
      )
      .orderBy(asc(items.code));

    const issues = itemRows.map((row) => ({
      ...row,
      requiredQty: totalByItemId.get(row.itemId)!,
    }));

    const paged = issues.slice(reqDto.offset, reqDto.offset + reqDto.limit);

    return new OffsetPaginatedDto(
      plainToInstance(ItemIssueResDto, paged, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(issues.length, reqDto),
    );
  }

  /** Clone một item. FG: giữ nguyên `code`, mang `revision` người dùng nhập, nhân bản cả cây BOM.
   * SUPPLY: "tạo vật tư tương tự" — `code` mới bắt buộc (`E276`), `revision` giữ mặc định,
   * `name` tuỳ chọn, không có BOM. Cả hai giữ `clonedFromItemId` và `item_files`. */
  async copyItem(
    itemId: string,
    reqDto: CopyItemReqDto,
    userId: string,
  ): Promise<void> {
    const item = await this.ensureItemExists(itemId);
    const { code, name, revision } = this.resolveCopyIdentity(item, reqDto);

    await this.validateCodeRevisionUniqueness(code, revision);

    // 1. Đọc BOM + tài liệu đính kèm gốc trước khi mở transaction (vật tư không có BOM → null)
    const bomStructure = await this.getBomStructureToCopy(itemId);

    const itemFilesToCopy = await this.db
      .select({ fileId: itemFiles.fileId })
      .from(itemFiles)
      .where(eq(itemFiles.itemId, itemId));

    // 2. Mở transaction để ghi dữ liệu mới
    try {
      await this.db.transaction(async (tx) => {
        const {
          id: clonedFromItemId,
          revision: _revision,
          createdAt,
          updatedAt,
          deletedAt,
          createdBy,
          ...copyFields
        } = item;

        const [createdItem] = await tx
          .insert(items)
          .values({
            ...copyFields,
            code,
            name,
            revision,
            clonedFromItemId,
            createdBy: userId,
          })
          .returning({ id: items.id });

        if (bomStructure) {
          await this.copyBomTree(
            tx,
            createdItem.id,
            item.code,
            bomStructure,
            userId,
          );
        }

        if (itemFilesToCopy.length) {
          await this.replaceFiles(
            tx,
            createdItem.id,
            itemFilesToCopy.map((row) => row.fileId),
          );
        }
      });
    } catch (error) {
      // Cùng backstop TOCTOU với `createItem`/`updateItem` — trùng cặp `(code, revision)` sinh ra
      // giữa lúc kiểm tra và lúc `INSERT` thật sự chạy.
      if (extractPostgresError(error)?.code === '23505') {
        throw new AppException(ErrorCode.E008, HttpStatus.CONFLICT);
      }
      throw error;
    }
  }

  private resolveCopyIdentity(
    item: ItemSelect,
    reqDto: CopyItemReqDto,
  ): ItemCopyIdentity {
    if (item.type === ItemType.SUPPLY) {
      if (!reqDto.code) {
        throw new AppException(ErrorCode.E276, HttpStatus.BAD_REQUEST);
      }
      return {
        code: reqDto.code,
        name: reqDto.name ?? item.name,
        revision: ItemsService.DEFAULT_REVISION,
      };
    }

    if (!reqDto.revision) {
      throw new AppException(ErrorCode.E277, HttpStatus.BAD_REQUEST);
    }
    return {
      code: item.code,
      name: item.name,
      revision: reqDto.revision,
    };
  }

  private async getBomStructureToCopy(
    itemId: string,
  ): Promise<ItemBomStructure | null> {
    const [bom] = await this.db
      .select({ id: boms.id })
      .from(boms)
      .where(eq(boms.itemId, itemId))
      .limit(1);

    if (!bom) return null;

    const bomItemsToCopy = await this.db.query.bomItems.findMany({
      where: { bomId: bom.id, deletedAt: { isNull: true } },
      orderBy: { level: 'asc', sortOrder: 'asc' },
    });

    return { bom, bomItems: bomItemsToCopy };
  }

  /** Nhân bản cây `bom_items` + công đoạn as-used (`bom_operations`) của từng node COMPONENT, cộng
   * công đoạn Cấp 0 (`routing_operations`, neo `bomId` — không phải một node `bom_items`)
   * — bảng riêng nên copy 2 bước độc lập. */
  private async copyBomTree(
    tx: DbTransaction,
    itemId: string,
    sourceItemCode: string,
    bomStructure: ItemBomStructure,
    userId: string,
  ): Promise<void> {
    const [newBom] = await tx
      .insert(boms)
      .values({ itemId, createdBy: userId })
      .returning({ id: boms.id });

    const newIdByOldId = new Map<string, string>();

    const newItems = bomStructure.bomItems.map(
      ({
        id: oldId,
        parentId: oldParentId,
        bomId: _bomId,
        createdAt,
        updatedAt,
        ...node
      }) => {
        const id = crypto.randomUUID();
        newIdByOldId.set(oldId, id);

        return {
          ...node,
          id,
          bomId: newBom.id,
          parentId: oldParentId
            ? (newIdByOldId.get(oldParentId) ?? null)
            : null,
          createdBy: userId,
        };
      },
    );

    if (newItems.length) {
      await tx.insert(bomItems).values(newItems);

      await this.copyBomSteps(tx, itemId, sourceItemCode, newIdByOldId, userId);
    }

    await this.copyRoutingSteps(
      tx,
      itemId,
      sourceItemCode,
      bomStructure.bom.id,
      newBom.id,
      userId,
    );
  }

  private async copyBomSteps(
    tx: DbTransaction,
    itemId: string,
    sourceItemCode: string,
    newBomItemIdByOldId: Map<string, string>,
    userId: string,
  ): Promise<void> {
    const sourceSteps = await tx
      .select({
        bomItemId: bomOperations.bomItemId,
        operationId: bomOperations.operationId,
        type: bomOperations.type,
        sortOrder: bomOperations.sortOrder,
        note: bomOperations.note,
        operationCode: operations.code,
        operationName: operations.name,
        partCode: bomItems.code,
      })
      .from(bomOperations)
      .innerJoin(operations, eq(operations.id, bomOperations.operationId))
      .innerJoin(bomItems, eq(bomItems.id, bomOperations.bomItemId))
      .where(
        and(
          inArray(bomOperations.bomItemId, [...newBomItemIdByOldId.keys()]),
          isNull(bomOperations.deletedAt),
        ),
      );

    if (sourceSteps.length === 0) {
      return;
    }

    const copiedSteps = sourceSteps.map((step) => ({
      ...step,
      id: crypto.randomUUID(),
      bomItemId: newBomItemIdByOldId.get(step.bomItemId)!,
    }));

    await tx.insert(bomOperations).values(
      copiedSteps.map((step) => ({
        id: step.id,
        bomItemId: step.bomItemId,
        operationId: step.operationId,
        type: step.type,
        sortOrder: step.sortOrder,
        note: step.note,
        createdBy: userId,
      })),
    );

    await tx.insert(itemOperationLogs).values(
      copiedSteps.map((step) =>
        buildItemOperationLog({
          itemId,
          action: ItemOperationLogAction.COPIED,
          sourceItemCode,
          step,
          performedBy: userId,
        }),
      ),
    );
  }

  private async copyRoutingSteps(
    tx: DbTransaction,
    itemId: string,
    sourceItemCode: string,
    sourceBomId: string,
    newBomId: string,
    userId: string,
  ): Promise<void> {
    const sourceSteps = await tx
      .select({
        operationId: routingOperations.operationId,
        type: routingOperations.type,
        sortOrder: routingOperations.sortOrder,
        note: routingOperations.note,
        operationCode: operations.code,
        operationName: operations.name,
      })
      .from(routingOperations)
      .innerJoin(operations, eq(operations.id, routingOperations.operationId))
      .where(
        and(
          eq(routingOperations.bomId, sourceBomId),
          isNull(routingOperations.deletedAt),
        ),
      );

    if (sourceSteps.length === 0) {
      return;
    }

    const copiedSteps = sourceSteps.map((step) => ({
      ...step,
      id: crypto.randomUUID(),
    }));

    await tx.insert(routingOperations).values(
      copiedSteps.map((step) => ({
        id: step.id,
        bomId: newBomId,
        operationId: step.operationId,
        type: step.type,
        sortOrder: step.sortOrder,
        note: step.note,
        createdBy: userId,
      })),
    );

    await tx.insert(itemOperationLogs).values(
      copiedSteps.map((step) =>
        buildItemOperationLog({
          itemId,
          action: ItemOperationLogAction.COPIED,
          sourceItemCode,
          step,
          performedBy: userId,
        }),
      ),
    );
  }

  private async ensureItemExists(itemId: string) {
    const existing = await this.db.query.items.findFirst({
      where: { id: itemId, deletedAt: { isNull: true } },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E007, HttpStatus.NOT_FOUND);
    }

    return existing;
  }

  private async validateCodeRevisionUniqueness(
    code: string,
    revision: string,
    ignoredItemId?: string,
  ): Promise<void> {
    const existing = await this.db.query.items.findFirst({
      columns: { id: true },
      where: {
        code,
        revision,
        deletedAt: { isNull: true },
        id: ignoredItemId ? { ne: ignoredItemId } : EmptyFilter,
      },
    });

    if (existing) {
      throw new AppException(ErrorCode.E008, HttpStatus.CONFLICT);
    }
  }

  private async ensureUnitExists(unitId: string): Promise<void> {
    const existing = await this.db.query.units.findFirst({
      columns: { id: true },
      where: { id: unitId },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E011, HttpStatus.NOT_FOUND);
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

  private async ensureSupplierExists(supplierId: string): Promise<void> {
    const existing = await this.db.query.suppliers.findFirst({
      columns: { id: true },
      where: { id: supplierId, deletedAt: { isNull: true } },
    });

    if (!existing) {
      throw new AppException(ErrorCode.E019, HttpStatus.NOT_FOUND);
    }
  }

  private async ensureItemCategoryExists(
    itemCategoryId: string,
  ): Promise<void> {
    const [existing] = await this.db
      .select({ id: itemCategories.id })
      .from(itemCategories)
      .where(eq(itemCategories.id, itemCategoryId))
      .limit(1);

    if (!existing) {
      throw new AppException(ErrorCode.E323, HttpStatus.NOT_FOUND);
    }
  }
}
