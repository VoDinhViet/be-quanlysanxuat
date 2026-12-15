import { HttpStatus, Inject, Injectable, StreamableFile } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { and, asc, count, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import {
  buildXlsxBuffer,
  ensureExportWithinLimit,
  EXPORT_ROW_LIMIT,
  XLSX_MIME,
} from '../../common/utils/excel.js';
import { hasFields } from '../../common/utils/object.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { getFileTimestamp } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import type { Database, DbTransaction } from '../../database/database.type.js';
import {
  outsourcingOrders,
  outsourcingReceipts,
  purchaseOrders,
  purchaseQuotationItemSuppliers,
  supplierFiles,
  supplierGroups,
  supplierPaymentInfo,
  supplierRepresentatives,
  supplierReturns,
  suppliers,
  SupplierStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { FilesService } from '../files/files.service.js';
import { CreateSupplierReqDto } from './dto/create-supplier.req.dto.js';
import { ExportSuppliersReqDto } from './dto/export-suppliers.req.dto.js';
import { GetSupplierOptionsReqDto } from './dto/get-supplier-options.req.dto.js';
import { GetSuppliersReqDto } from './dto/get-suppliers.req.dto.js';
import { PageSupplierResDto } from './dto/page-supplier.res.dto.js';
import { SupplierRefResDto } from './dto/supplier-ref.res.dto.js';
import { SupplierResDto } from './dto/supplier.res.dto.js';
import { SupplierStatsResDto } from './dto/supplier-stats.res.dto.js';
import { UpdateSupplierReqDto } from './dto/update-supplier.req.dto.js';
import { SUPPLIER_EXPORT_COLUMNS, SupplierExport } from './suppliers.export.js';

@Injectable()
export class SuppliersService {
  // Trần giống `CustomersService.OPTIONS_LIMIT`: danh sách dropdown không phân trang phải có giới hạn.
  private static readonly OPTIONS_LIMIT = 100;

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly filesService: FilesService,
  ) {}

  async getSuppliers(
    reqDto: GetSuppliersReqDto,
  ): Promise<OffsetPaginatedDto<PageSupplierResDto>> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
    const filtersOf = (table: typeof suppliers) =>
      and(
        isNull(table.deletedAt),
        keyword
          ? or(
              unaccentILike(table.code, keyword),
              unaccentILike(table.name, keyword),
              unaccentILike(table.taxCode, keyword),
              inArray(
                table.id,
                this.db
                  .select({ id: supplierRepresentatives.supplierId })
                  .from(supplierRepresentatives)
                  .where(unaccentILike(supplierRepresentatives.name, keyword)),
              ),
            )
          : undefined,
        reqDto.status ? eq(table.status, reqDto.status) : undefined,
        reqDto.supplierGroupId
          ? eq(table.supplierGroupId, reqDto.supplierGroupId)
          : undefined,
        reqDto.countryId ? eq(table.countryId, reqDto.countryId) : undefined,
      );

    const [listedSuppliers, [{ total }]] = await Promise.all([
      this.db.query.suppliers.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: reqDto.limit,
        offset: reqDto.offset,
        orderBy: { createdAt: 'desc' },
        with: {
          group: true,
          creatorBy: true,
          files: { with: { file: true } },
          logoFile: true,
          representatives: true,
          country: true,
          payment: true,
        },
      }),
      this.db
        .select({ total: count() })
        .from(suppliers)
        .where(filtersOf(suppliers)),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(PageSupplierResDto, listedSuppliers, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, reqDto),
    );
  }

  async exportSuppliers(
    reqDto: ExportSuppliersReqDto,
  ): Promise<StreamableFile> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
    const where = and(
      isNull(suppliers.deletedAt),
      keyword
        ? or(
            unaccentILike(suppliers.code, keyword),
            unaccentILike(suppliers.name, keyword),
            unaccentILike(suppliers.taxCode, keyword),
            inArray(
              suppliers.id,
              this.db
                .select({ id: supplierRepresentatives.supplierId })
                .from(supplierRepresentatives)
                .where(unaccentILike(supplierRepresentatives.name, keyword)),
            ),
          )
        : undefined,
      reqDto.status ? eq(suppliers.status, reqDto.status) : undefined,
      reqDto.supplierGroupId
        ? eq(suppliers.supplierGroupId, reqDto.supplierGroupId)
        : undefined,
      reqDto.countryId ? eq(suppliers.countryId, reqDto.countryId) : undefined,
    );

    const listedSuppliers = await this.db
      .select({
        id: suppliers.id,
        code: suppliers.code,
        name: suppliers.name,
        groupName: supplierGroups.name,
        taxCode: suppliers.taxCode,
        phoneNumber: suppliers.phoneNumber,
        status: suppliers.status,
      })
      .from(suppliers)
      .leftJoin(
        supplierGroups,
        eq(supplierGroups.id, suppliers.supplierGroupId),
      )
      .where(where)
      .orderBy(desc(suppliers.createdAt))
      .limit(EXPORT_ROW_LIMIT + 1);
    ensureExportWithinLimit(listedSuppliers.length);

    // Người đại diện chính, không có thì người đầu tiên — cùng cách màn hình danh sách chọn.
    const primaryRepresentatives = await this.db
      .selectDistinctOn([supplierRepresentatives.supplierId], {
        supplierId: supplierRepresentatives.supplierId,
        name: supplierRepresentatives.name,
      })
      .from(supplierRepresentatives)
      .where(
        inArray(
          supplierRepresentatives.supplierId,
          listedSuppliers.map((supplier) => supplier.id),
        ),
      )
      .orderBy(
        supplierRepresentatives.supplierId,
        desc(supplierRepresentatives.isPrimary),
        asc(supplierRepresentatives.createdAt),
      );
    const representativeNameBySupplierId = new Map(
      primaryRepresentatives.map((representative) => [
        representative.supplierId,
        representative.name,
      ]),
    );

    const supplierExports: SupplierExport[] = listedSuppliers.map(
      (supplier) => ({
        ...supplier,
        representativeName:
          representativeNameBySupplierId.get(supplier.id) ?? null,
      }),
    );
    const buffer = await buildXlsxBuffer(
      'Nhà cung cấp',
      SUPPLIER_EXPORT_COLUMNS,
      supplierExports,
    );

    return new StreamableFile(buffer, {
      type: XLSX_MIME,
      disposition: `attachment; filename="suppliers-${getFileTimestamp()}.xlsx"`,
    });
  }

  async getSupplierOptions(
    reqDto: GetSupplierOptionsReqDto,
  ): Promise<SupplierRefResDto[]> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;

    const matchedSuppliers = await this.db.query.suppliers.findMany({
      columns: { id: true, code: true, name: true },
      where: {
        deletedAt: { isNull: true },
        RAW: (table) =>
          keyword
            ? (or(
                unaccentILike(table.code, keyword),
                unaccentILike(table.name, keyword),
              ) ?? EmptyFilter)
            : EmptyFilter,
      },
      // Sắp theo tên vì danh sách này đổ thẳng vào dropdown.
      orderBy: { name: 'asc' },
      limit: SuppliersService.OPTIONS_LIMIT,
    });

    return plainToInstance(SupplierRefResDto, matchedSuppliers, {
      excludeExtraneousValues: true,
    });
  }

  async getSupplierStats(): Promise<SupplierStatsResDto> {
    const statusCounts = await this.db
      .select({ status: suppliers.status, total: count() })
      .from(suppliers)
      .where(isNull(suppliers.deletedAt))
      .groupBy(suppliers.status);

    const byStatus = Object.fromEntries(
      statusCounts.map((statusCount) => [
        statusCount.status,
        statusCount.total,
      ]),
    );

    return plainToInstance(
      SupplierStatsResDto,
      {
        total: statusCounts.reduce(
          (sum, statusCount) => sum + statusCount.total,
          0,
        ),
        active: byStatus[SupplierStatus.ACTIVE] ?? 0,
        paused: byStatus[SupplierStatus.PAUSED] ?? 0,
        stopped: byStatus[SupplierStatus.STOPPED] ?? 0,
      },
      { excludeExtraneousValues: true },
    );
  }

  async getSupplier(supplierId: string): Promise<SupplierResDto> {
    const supplier = await this.db.query.suppliers.findFirst({
      where: { id: supplierId, deletedAt: { isNull: true } },
      with: {
        group: true,
        creatorBy: true,
        files: { with: { file: true } },
        logoFile: true,
        representatives: true,
        country: true,
        payment: true,
      },
    });

    if (!supplier) {
      throw new AppException(ErrorCode.E019, HttpStatus.NOT_FOUND);
    }

    return plainToInstance(SupplierResDto, supplier, {
      excludeExtraneousValues: true,
    });
  }

  async createSupplier(
    reqDto: CreateSupplierReqDto,
    userId: string,
  ): Promise<void> {
    await this.validateCodeUniqueness(reqDto.code);
    if (reqDto.taxCode) {
      await this.validateTaxCodeUniqueness(reqDto.taxCode);
    }
    if (reqDto.supplierGroupId) {
      await this.ensureSupplierGroupExists(reqDto.supplierGroupId);
    }
    if (reqDto.countryId) {
      await this.ensureCountryExists(reqDto.countryId);
    }
    await this.linkSuppliedFiles(reqDto);

    // `payment` / `representatives` / `fileIds` nằm ở bảng riêng — tách ra để phần còn lại của DTO
    // ghi thẳng vào dòng `suppliers`.
    const { payment, representatives, fileIds, ...supplierFields } = reqDto;

    await this.db.transaction(async (tx) => {
      const [supplier] = await tx
        .insert(suppliers)
        .values({ ...supplierFields, createdBy: userId })
        .returning({ id: suppliers.id });

      // Mỗi nhà cung cấp luôn có đúng một dòng thông tin thanh toán, tạo ngay lúc này.
      await tx
        .insert(supplierPaymentInfo)
        .values({ supplierId: supplier.id, ...payment });

      if (fileIds?.length) {
        await this.replaceFiles(tx, supplier.id, fileIds);
      }

      if (representatives?.length) {
        await this.replaceRepresentatives(tx, supplier.id, representatives);
      }
    });
  }

  async updateSupplier(
    supplierId: string,
    reqDto: UpdateSupplierReqDto,
  ): Promise<void> {
    await this.ensureSupplierExists(supplierId);

    if (reqDto.code) {
      await this.validateCodeUniqueness(reqDto.code, supplierId);
    }
    if (reqDto.taxCode) {
      await this.validateTaxCodeUniqueness(reqDto.taxCode, supplierId);
    }
    if (reqDto.supplierGroupId) {
      await this.ensureSupplierGroupExists(reqDto.supplierGroupId);
    }
    if (reqDto.countryId) {
      await this.ensureCountryExists(reqDto.countryId);
    }
    await this.linkSuppliedFiles(reqDto);

    const { payment, representatives, fileIds, ...supplierFields } = reqDto;

    await this.db.transaction(async (tx) => {
      // `updated_at` do `$onUpdate` của cột tự cập nhật.
      // Body chỉ có `payment`, `representatives` hoặc `fileIds` thì không còn cột nào để set.
      if (hasFields(supplierFields)) {
        await tx
          .update(suppliers)
          .set(supplierFields)
          .where(eq(suppliers.id, supplierId));
      }

      if (payment && hasFields(payment)) {
        // Dòng thanh toán luôn có sẵn (tạo ở `createSupplier`); chỉ ghi đè các trường được gửi,
        // phần còn lại giữ nguyên.
        await tx
          .update(supplierPaymentInfo)
          .set(payment)
          .where(eq(supplierPaymentInfo.supplierId, supplierId));
      }

      if (fileIds) {
        await this.replaceFiles(tx, supplierId, fileIds);
      }

      if (representatives) {
        await this.replaceRepresentatives(tx, supplierId, representatives);
      }
    });
  }

  async deleteSupplier(supplierId: string): Promise<void> {
    await this.ensureSupplierExists(supplierId);
    await this.ensureSupplierNotInUse(supplierId);

    await this.db
      .update(suppliers)
      .set({ deletedAt: new Date() })
      .where(eq(suppliers.id, supplierId));
  }

  /** Chặn xoá khi còn chứng từ mua hàng/gia công trỏ tới — cả 5 bảng dưới đều FK `restrict`, xoá
   * mềm không tự kích hoạt ràng buộc đó nên phải tự kiểm ở tầng service. */
  private async ensureSupplierNotInUse(supplierId: string): Promise<void> {
    const referencingTables = [
      purchaseOrders,
      purchaseQuotationItemSuppliers,
      outsourcingOrders,
      outsourcingReceipts,
      supplierReturns,
    ];

    const references = await Promise.all(
      referencingTables.map((table) =>
        this.db
          .select({ id: table.id })
          .from(table)
          .where(eq(table.supplierId, supplierId))
          .limit(1),
      ),
    );

    if (references.some((tableReferences) => tableReferences.length > 0)) {
      throw new AppException(ErrorCode.E247, HttpStatus.CONFLICT);
    }
  }

  /**
   * Validates every file id the request carries and marks them linked, so the orphan sweeper
   * leaves them alone. Runs **before** the transaction on purpose — see `FilesService.linkFiles`.
   */
  private async linkSuppliedFiles(
    reqDto: CreateSupplierReqDto | UpdateSupplierReqDto,
  ): Promise<void> {
    const fileIds = [reqDto.logoFileId, ...(reqDto.fileIds ?? [])].filter(
      (id): id is string => Boolean(id),
    );

    await this.filesService.linkFiles(fileIds);
  }

  /** Replace-all. `tx` is required so a caller cannot accidentally write outside the transaction. */
  private async replaceFiles(
    tx: DbTransaction,
    supplierId: string,
    fileIds: string[],
  ): Promise<void> {
    await tx
      .delete(supplierFiles)
      .where(eq(supplierFiles.supplierId, supplierId));

    if (fileIds.length) {
      await tx
        .insert(supplierFiles)
        .values(fileIds.map((fileId) => ({ supplierId, fileId })));
    }
  }

  private async replaceRepresentatives(
    tx: DbTransaction,
    supplierId: string,
    representatives: CreateSupplierReqDto['representatives'],
  ): Promise<void> {
    await tx
      .delete(supplierRepresentatives)
      .where(eq(supplierRepresentatives.supplierId, supplierId));

    if (representatives?.length) {
      await tx.insert(supplierRepresentatives).values(
        representatives.map((representative) => ({
          supplierId,
          name: representative.name,
          phoneNumber: representative.phoneNumber,
          isPrimary: representative.isPrimary ?? false,
        })),
      );
    }
  }

  private async ensureSupplierExists(supplierId: string): Promise<void> {
    const supplier = await this.db.query.suppliers.findFirst({
      columns: { id: true },
      where: { id: supplierId, deletedAt: { isNull: true } },
    });

    if (!supplier) {
      throw new AppException(ErrorCode.E019, HttpStatus.NOT_FOUND);
    }
  }

  private async validateCodeUniqueness(
    code: string,
    ignoredSupplierId?: string,
  ): Promise<void> {
    const duplicateSupplier = await this.db.query.suppliers.findFirst({
      columns: { id: true },
      where: {
        code,
        id: ignoredSupplierId ? { ne: ignoredSupplierId } : EmptyFilter,
      },
    });

    if (duplicateSupplier) {
      throw new AppException(ErrorCode.E020, HttpStatus.CONFLICT);
    }
  }

  private async validateTaxCodeUniqueness(
    taxCode: string,
    ignoredSupplierId?: string,
  ): Promise<void> {
    const duplicateSupplier = await this.db.query.suppliers.findFirst({
      columns: { id: true },
      where: {
        taxCode,
        id: ignoredSupplierId ? { ne: ignoredSupplierId } : EmptyFilter,
      },
    });

    if (duplicateSupplier) {
      throw new AppException(ErrorCode.E022, HttpStatus.CONFLICT);
    }
  }

  private async ensureSupplierGroupExists(
    supplierGroupId: string,
  ): Promise<void> {
    const supplierGroup = await this.db.query.supplierGroups.findFirst({
      columns: { id: true },
      where: { id: supplierGroupId },
    });

    if (!supplierGroup) {
      throw new AppException(ErrorCode.E021, HttpStatus.NOT_FOUND);
    }
  }

  private async ensureCountryExists(countryId: string): Promise<void> {
    const country = await this.db.query.countries.findFirst({
      columns: { id: true },
      where: { id: countryId },
    });

    if (!country) {
      throw new AppException(ErrorCode.E023, HttpStatus.NOT_FOUND);
    }
  }
}
