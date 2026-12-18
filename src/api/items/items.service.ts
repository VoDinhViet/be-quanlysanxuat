import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { HttpStatus, Injectable, StreamableFile } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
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
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { roundDecimal } from '../../common/utils/decimal.js';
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
  bomLines,
  ItemSelect,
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
  productionJobBomItems,
  productionJobs,
  productionOrderItems,
  productionOrders,
  productOperations,
  purchaseRequestItems,
  suppliers,
  units,
  users,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import {
  loadBomLinesByProductId,
  sumSupplyQuantities,
} from '../boms/product-structure.query.js';
import { buildItemOperationLog } from '../product-operations/item-operation-log.js';
import { FilesService } from '../files/files.service.js';
import { getOnHandQuantityByItemId } from '../inventory/item-stock.query.js';
import type { CopyItemReq } from './schemas/copy-item.req.schema.js';
import type { CreateItemReq } from './schemas/create-item.req.schema.js';
import type { ExportItemsReq } from './schemas/export-items.req.schema.js';
import type { GetItemIssuesReq } from './schemas/get-item-issues.req.schema.js';
import type { GetItemOptionsReq } from './schemas/get-item-options.req.schema.js';
import type { GetItemsReq } from './schemas/get-items.req.schema.js';
import type { UpdateItemReq } from './schemas/update-item.req.schema.js';
import type { ItemCopyIdentity } from './types/item-copy-identity.type.js';
import { ITEM_EXPORT_COLUMNS } from './items.export.js';
import {
  hasMatchingImportHeader,
  ITEM_IMPORT_FIELDS,
  ITEM_IMPORT_MAX_ROWS,
  ITEM_IMPORT_TEMPLATE_DOWNLOAD_NAME,
  ITEM_IMPORT_TEMPLATE_FILE,
  parseImportRows,
} from './items.import.js';
import { z } from 'zod';
import {
  itemIssueResSchema,
  type ItemIssueRes,
} from './schemas/item-issue.res.schema.js';
import {
  itemOptionResSchema,
  type ItemOptionRes,
} from './schemas/item-option.res.schema.js';
import {
  itemDeleteBlockersResSchema,
  type ItemDeleteBlockersRes,
} from './schemas/item-delete-blockers.res.schema.js';
import { itemResSchema, type ItemRes } from './schemas/item.res.schema.js';
import {
  pageItemResSchema,
  type PageItemRes,
} from './schemas/page-item.res.schema.js';

/** Thao tác bị chứng từ đang giữ item chặn lại. */
type BlockedAction = 'delete' | 'update';

/** Một lần chép BOM và công đoạn từ sản phẩm nguồn sang sản phẩm vừa tạo. */
type ProductStructureCopy = {
  sourceProductId: string;
  sourceProductCode: string;
  productId: string;
  userId: string;
};

@Injectable()
export class ItemsService {
  private static readonly MAX_EXPORT_ROWS = 10_000;
  private static readonly DEFAULT_REVISION = 'R01';
  private static readonly MAX_BLOCKERS_PER_KIND = 20;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly filesService: FilesService,
  ) {}

  async getItems(query: GetItemsReq): Promise<OffsetPaginatedDto<PageItemRes>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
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
        query.type?.length ? inArray(table.type, query.type) : undefined,
        query.partnerId ? eq(table.partnerId, query.partnerId) : undefined,
        query.supplierId ? eq(table.supplierId, query.supplierId) : undefined,
        query.itemCategoryId
          ? eq(table.itemCategoryId, query.itemCategoryId)
          : undefined,
        query.status ? eq(table.status, query.status) : undefined,
      );

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.items.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: query.limit,
        offset: getOffset(query),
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

    const onHandByItemId = query.withOnHand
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
      z.array(pageItemResSchema).parse(pageItems),
      new OffsetPaginationDto(total, query),
    );
  }

  /** Cắt im lặng ở `MAX_EXPORT_ROWS`, không báo lỗi khi vượt trần. Bộ lọc tách riêng khỏi
   * `getItems` dù trông giống nhau — hai route độc lập, sửa filter route nào chỉ route đó đổi. */
  async exportItems(query: ExportItemsReq): Promise<StreamableFile> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const where = and(
      isNull(items.deletedAt),
      keyword
        ? or(
            unaccentILike(items.code, keyword),
            unaccentILike(items.revision, keyword),
            unaccentILike(items.name, keyword),
          )
        : undefined,
      query.type?.length ? inArray(items.type, query.type) : undefined,
      query.partnerId ? eq(items.partnerId, query.partnerId) : undefined,
      query.supplierId ? eq(items.supplierId, query.supplierId) : undefined,
      query.itemCategoryId
        ? eq(items.itemCategoryId, query.itemCategoryId)
        : undefined,
      query.status ? eq(items.status, query.status) : undefined,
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

  async getItemOptions(query: GetItemOptionsReq): Promise<ItemOptionRes[]> {
    const keyword = query.q ? containsPattern(query.q) : undefined;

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
        type: query.type || EmptyFilter,
      },
      // Alphabetical, because this list is rendered straight into a dropdown.
      orderBy: { name: 'asc' },
      // Trần cứng: `items` là dữ liệu người dùng tự tạo (thêm cả nhân bản qua `POST /:id/copy`),
      // không phải catalogue nhỏ cố định như units/countries.
      limit: 100,
    });

    return z.array(itemOptionResSchema).parse(entities);
  }

  async getItem(itemId: string): Promise<ItemRes> {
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

    return itemResSchema.parse(item);
  }

  async createItem(body: CreateItemReq, userId: string): Promise<void> {
    const type = body.type ?? ItemType.FG;

    // Mã vật tư do người dùng tự đặt; chỉ FG mới tự sinh `SPxxxx` khi bỏ trống.
    if (type === ItemType.SUPPLY && !body.code) {
      throw new AppException(ErrorCode.E276, HttpStatus.BAD_REQUEST);
    }

    if (body.code) {
      await this.validateCodeRevisionUniqueness(
        body.code,
        body.revision ?? ItemsService.DEFAULT_REVISION,
      );
    }

    if (type === ItemType.FG && !body.partnerId) {
      throw new AppException(ErrorCode.E295, HttpStatus.UNPROCESSABLE_ENTITY);
    }

    await this.ensureUnitExists(body.unitId);
    if (body.partnerId) {
      await this.ensureBusinessPartnerExists(body.partnerId);
    }
    if (body.supplierId) {
      await this.ensureSupplierExists(body.supplierId);
    }
    if (body.itemCategoryId) {
      await this.ensureItemCategoryExists(body.itemCategoryId);
    }
    await this.linkSuppliedFiles(body);

    // `fileIds` sống ở bảng riêng `item_files` — tách khỏi phần spread thẳng vào `items`.
    const { fileIds, ...itemFields } = body;

    try {
      await this.db.transaction(async (tx) => {
        // Chỉ FG tự sinh mã `SPxxxx`; vật tư luôn do người dùng nhập (`E276` nếu thiếu).
        const code =
          body.code ?? (await generateDocumentCode(tx, DocumentType.ITEM_FG));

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

  async updateItem(itemId: string, body: UpdateItemReq): Promise<void> {
    const existing = await this.ensureItemExists(itemId);

    if (body.code !== undefined || body.revision !== undefined) {
      await this.validateCodeRevisionUniqueness(
        body.code ?? existing.code,
        body.revision ?? existing.revision,
        itemId,
      );
    }
    if (body.unitId) {
      await this.ensureUnitExists(body.unitId);
    }
    if (body.partnerId) {
      await this.ensureBusinessPartnerExists(body.partnerId);
    }
    if (body.supplierId) {
      await this.ensureSupplierExists(body.supplierId);
    }
    if (body.itemCategoryId) {
      await this.ensureItemCategoryExists(body.itemCategoryId);
    }
    const changesCodeOrUnit =
      (body.code !== undefined && body.code !== existing.code) ||
      (body.unitId !== undefined && body.unitId !== existing.unitId);
    if (changesCodeOrUnit) {
      await this.ensureItemNotInUse(itemId, 'update');
      await this.ensureItemHasNoStockDocuments(itemId);
    }
    await this.linkSuppliedFiles(body);

    const { fileIds, ...itemFields } = body;

    try {
      await this.db.transaction(async (tx) => {
        // `updated_at` do `$onUpdate` của cột tự cập nhật. Bỏ qua `UPDATE` khi request chỉ gửi
        // `fileIds`, kẻo drizzle báo "No values to set".
        if (Object.keys(itemFields).length > 0) {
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

  async getDeleteBlockers(itemId: string): Promise<ItemDeleteBlockersRes> {
    await this.ensureItemExists(itemId);
    const [documents, products] = await Promise.all([
      this.findBlockingDocuments(itemId, 'delete'),
      this.findParentProducts(itemId),
    ]);

    return itemDeleteBlockersResSchema.parse({ ...documents, products });
  }

  async deleteItem(itemId: string): Promise<void> {
    await this.ensureItemExists(itemId);
    await this.ensureItemNotInUse(itemId, 'delete');
    await this.ensureItemNotInOtherBoms(itemId);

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

  /** Chặn xoá hoặc đổi mã/ĐVT khi item còn nằm trong Đơn hàng, Lệnh sản xuất hoặc Job (`E255`,
   * `details` liệt kê mã chứng từ). Không xét BOM: đổi mã hay ĐVT không làm hỏng BOM sản phẩm cha. */
  private async ensureItemNotInUse(
    itemId: string,
    purpose: BlockedAction,
  ): Promise<void> {
    const documents = await this.findBlockingDocuments(itemId, purpose);

    const details: ErrorDetailDto[] = Object.entries(documents)
      .filter(([, blocking]) => blocking.length > 0)
      .map(([property, blocking]) => ({
        property,
        code: ErrorCode.E255,
        message: blocking.map((document) => document.code).join(', '),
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

  /** Sản phẩm con và vật tư là item thật trong BOM của sản phẩm cha, nên xoá chúng làm hỏng BOM đó
   * (`E255`, liệt kê mã sản phẩm cha kèm revision). Chặn từ 17/12/2026 (VĐ05). */
  private async ensureItemNotInOtherBoms(itemId: string): Promise<void> {
    const parentProducts = await this.findParentProducts(itemId);

    if (parentProducts.length > 0) {
      throw new AppException(ErrorCode.E255, HttpStatus.CONFLICT, undefined, [
        {
          property: 'products',
          code: ErrorCode.E255,
          message: parentProducts
            .map((product) => `${product.code} ${product.revision}`)
            .join(', '),
        },
      ]);
    }
  }

  /**
   * Đơn hàng, LSX và Job đang giữ item, mỗi loại tối đa `MAX_BLOCKERS_PER_KIND` mã.
   *
   * Rules:
   * - Đơn hàng đã xoá mềm không chặn; đơn đã huỷ vẫn chặn. LSX và Job không có xoá mềm nên luôn chặn.
   * - Job chặn khi làm chính item. Khi xoá, Job có item trong bản chụp BOM
   *   (`production_job_bom_items`) cũng chặn: gỡ item khỏi BOM không gỡ khỏi Job đã chụp. Đổi mã
   *   hay ĐVT thì không, vì bản chụp đã chép mã, tên và ĐVT.
   */
  private async findBlockingDocuments(itemId: string, purpose: BlockedAction) {
    const inJobSnapshot = sql`exists (select 1 from ${productionJobBomItems} where ${productionJobBomItems.productionJobId} = ${productionJobs.id} and ${productionJobBomItems.itemId} = ${itemId})`;
    const [blockingOrders, blockingProductionOrders, blockingProductionJobs] =
      await Promise.all([
        this.db
          .selectDistinct({ id: orders.id, code: orders.code })
          .from(orderItems)
          .innerJoin(orders, eq(orders.id, orderItems.orderId))
          .where(and(eq(orderItems.itemId, itemId), isNull(orders.deletedAt)))
          .orderBy(orders.code)
          .limit(ItemsService.MAX_BLOCKERS_PER_KIND),
        this.db
          .selectDistinct({
            id: productionOrders.id,
            code: productionOrders.code,
          })
          .from(productionOrderItems)
          .innerJoin(
            productionOrders,
            eq(productionOrders.id, productionOrderItems.productionOrderId),
          )
          .where(eq(productionOrderItems.itemId, itemId))
          .orderBy(productionOrders.code)
          .limit(ItemsService.MAX_BLOCKERS_PER_KIND),
        this.db
          .select({ id: productionJobs.id, code: productionJobs.code })
          .from(productionJobs)
          .where(
            purpose === 'delete'
              ? or(eq(productionJobs.itemId, itemId), inJobSnapshot)
              : eq(productionJobs.itemId, itemId),
          )
          .orderBy(productionJobs.code)
          .limit(ItemsService.MAX_BLOCKERS_PER_KIND),
      ]);

    return {
      orders: blockingOrders,
      productionOrders: blockingProductionOrders,
      productionJobs: blockingProductionJobs,
    };
  }

  private async findParentProducts(itemId: string) {
    const parentProduct = alias(items, 'parent_product');
    return this.db
      .selectDistinct({
        id: parentProduct.id,
        code: parentProduct.code,
        revision: parentProduct.revision,
        name: parentProduct.name,
      })
      .from(bomLines)
      .innerJoin(parentProduct, eq(parentProduct.id, bomLines.productId))
      .where(
        and(
          eq(bomLines.itemId, itemId),
          isNull(bomLines.deletedAt),
          isNull(parentProduct.deletedAt),
        ),
      )
      .orderBy(parentProduct.code, parentProduct.revision)
      .limit(ItemsService.MAX_BLOCKERS_PER_KIND);
  }

  /**
   * Validates every file id the request carries and marks them linked, so the orphan sweeper
   * leaves them alone. Runs **before** the transaction on purpose — see `FilesService.linkFiles`.
   */
  private async linkSuppliedFiles(
    body: CreateItemReq | UpdateItemReq,
  ): Promise<void> {
    const fileIds = [body.imageFileId, ...(body.fileIds ?? [])].filter(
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

  /** "Thành phần vật tư": định mức vật tư đã bung qua mọi cấp sản phẩm con cho một sản phẩm, gộp
   * theo vật tư (`sumSupplyQuantities`): mỗi vật tư một dòng, định mức tách phần mua và phần khách
   * cấp. Phân trang trên mảng đã gộp vì BOM nhỏ. */
  async getItemIssues(
    itemId: string,
    query: GetItemIssuesReq,
  ): Promise<OffsetPaginatedDto<ItemIssueRes>> {
    await this.ensureItemExists(itemId);

    const totalsByItemId = sumSupplyQuantities(
      await loadBomLinesByProductId(this.db, itemId),
      itemId,
    );

    if (!totalsByItemId.size) {
      return new OffsetPaginatedDto([], new OffsetPaginationDto(0, query));
    }

    const keyword = query.q ? containsPattern(query.q) : undefined;
    const supplies = await this.db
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
          inArray(items.id, [...totalsByItemId.keys()]),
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

    const issues = supplies.map((supply) => {
      const totals = totalsByItemId.get(supply.itemId)!;
      return {
        ...supply,
        purchasedQty: totals.COMPANY,
        partnerSuppliedQty: totals.PARTNER,
        requiredQty: roundDecimal(totals.COMPANY + totals.PARTNER, 6),
      };
    });

    const paged = issues.slice(
      getOffset(query),
      getOffset(query) + query.limit,
    );

    return new OffsetPaginatedDto(
      z.array(itemIssueResSchema).parse(paged),
      new OffsetPaginationDto(issues.length, query),
    );
  }

  /** Clone một item. FG: giữ nguyên `code`, mang `revision` người dùng nhập, chép BOM và công đoạn.
   * SUPPLY: "tạo vật tư tương tự" — `code` mới bắt buộc (`E276`), `revision` giữ mặc định,
   * `name` tuỳ chọn, không có BOM. Cả hai giữ `clonedFromItemId` và `item_files`. */
  async copyItem(
    itemId: string,
    body: CopyItemReq,
    userId: string,
  ): Promise<void> {
    const item = await this.ensureItemExists(itemId);
    const { code, name, revision } = this.resolveCopyIdentity(item, body);

    await this.validateCodeRevisionUniqueness(code, revision);

    const itemFilesToCopy = await this.db
      .select({ fileId: itemFiles.fileId })
      .from(itemFiles)
      .where(eq(itemFiles.itemId, itemId));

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

        await this.copyProductStructure(tx, {
          sourceProductId: itemId,
          sourceProductCode: item.code,
          productId: createdItem.id,
          userId,
        });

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
    body: CopyItemReq,
  ): ItemCopyIdentity {
    if (item.type === ItemType.SUPPLY) {
      if (!body.code) {
        throw new AppException(ErrorCode.E276, HttpStatus.BAD_REQUEST);
      }
      return {
        code: body.code,
        name: body.name ?? item.name,
        revision: ItemsService.DEFAULT_REVISION,
      };
    }

    if (!body.revision) {
      throw new AppException(ErrorCode.E277, HttpStatus.BAD_REQUEST);
    }
    return {
      code: item.code,
      name: item.name,
      revision: body.revision,
    };
  }

  /** Chép công đoạn rồi dòng BOM của sản phẩm nguồn; sản phẩm con được dùng lại, không chép. Dòng
   * gắn công đoạn nào thì bản chép gắn công đoạn tương ứng của sản phẩm mới. */
  private async copyProductStructure(
    tx: DbTransaction,
    params: ProductStructureCopy,
  ): Promise<void> {
    const { sourceProductId, productId, userId } = params;
    const newOperationIdByOldId = await this.copyProductOperations(tx, params);

    const sourceLines = await tx.query.bomLines.findMany({
      columns: {
        itemId: true,
        quantity: true,
        productOperationId: true,
        suppliedBy: true,
        sortOrder: true,
        note: true,
      },
      where: { productId: sourceProductId, deletedAt: { isNull: true } },
    });

    if (sourceLines.length) {
      await tx.insert(bomLines).values(
        sourceLines.map((line) => ({
          ...line,
          productId,
          productOperationId: line.productOperationId
            ? newOperationIdByOldId.get(line.productOperationId)
            : null,
          createdBy: userId,
        })),
      );
    }
  }

  private async copyProductOperations(
    tx: DbTransaction,
    params: ProductStructureCopy,
  ): Promise<Map<string, string>> {
    const sourceSteps = await tx
      .select({
        sourceId: productOperations.id,
        operationId: productOperations.operationId,
        type: productOperations.type,
        sortOrder: productOperations.sortOrder,
        note: productOperations.note,
        operationCode: operations.code,
        operationName: operations.name,
      })
      .from(productOperations)
      .innerJoin(operations, eq(operations.id, productOperations.operationId))
      .where(
        and(
          eq(productOperations.productId, params.sourceProductId),
          isNull(productOperations.deletedAt),
        ),
      );

    const copiedSteps = sourceSteps.map((step) => ({
      ...step,
      id: crypto.randomUUID(),
    }));
    if (copiedSteps.length === 0) {
      return new Map();
    }

    await tx.insert(productOperations).values(
      copiedSteps.map((step) => ({
        id: step.id,
        productId: params.productId,
        operationId: step.operationId,
        type: step.type,
        sortOrder: step.sortOrder,
        note: step.note,
        createdBy: params.userId,
      })),
    );

    await tx.insert(itemOperationLogs).values(
      copiedSteps.map((step) =>
        buildItemOperationLog({
          itemId: params.productId,
          action: ItemOperationLogAction.COPIED,
          sourceItemCode: params.sourceProductCode,
          step,
          performedBy: params.userId,
        }),
      ),
    );

    return new Map(copiedSteps.map((step) => [step.sourceId, step.id]));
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
