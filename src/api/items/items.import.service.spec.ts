// Nạp trước `ItemRefResDto`: `item.res.dto` và `item-ref.res.dto` import vòng nhau, nạp `item.res.dto`
// trước thì `PickType` nhận class chưa khai báo.
import './dto/item-ref.res.dto.js';

import { HttpStatus, StreamableFile } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import ExcelJS from 'exceljs';
import postgres from 'postgres';
import { vi, type Mock } from 'vitest';

import { readXlsxRows, XLSX_MIME } from '../../common/utils/excel.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { items, ItemType } from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import {
  hasMatchingImportHeader,
  ITEM_IMPORT_FIELDS,
  ITEM_IMPORT_MAX_ROWS,
  ITEM_IMPORT_TEMPLATE_DOWNLOAD_NAME,
} from './items.import.js';
import { ItemsService } from './items.service.js';

const userId = 'user-id';
const headerCells = ITEM_IMPORT_FIELDS.map((field) => field.header);

type ImportCells = Record<string, string | number>;

const buildWorkbookBuffer = async (
  header: string[],
  dataRows: ImportCells[],
): Promise<Buffer> => {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Vật tư');
  worksheet.addRow(header);
  for (const cellsByHeader of dataRows) {
    worksheet.addRow(header.map((name) => cellsByHeader[name] ?? ''));
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
};

const xlsxFile = async (
  dataRows: ImportCells[],
  header = headerCells,
): Promise<Express.Multer.File> =>
  ({
    mimetype: XLSX_MIME,
    buffer: await buildWorkbookBuffer(header, dataRows),
  }) as Express.Multer.File;

const validRow = (code: string, extra: ImportCells = {}): ImportCells => ({
  'Mã vật tư': code,
  'Tên vật tư': `Vật tư ${code}`,
  'Mã đơn vị tính': 'CAI',
  ...extra,
});

// Kiểu khai báo của `postgres` chỉ nhận chuỗi, còn lúc chạy constructor nhận cả object trường lỗi.
const PostgresErrorFromFields =
  postgres.PostgresError as unknown as new (fields: {
    message: string;
    code: string;
  }) => Error;

const postgresError = (code: string) =>
  new PostgresErrorFromFields({ message: 'db error', code });

describe('ItemsService import', () => {
  let service: ItemsService;
  let insertValues: Mock;
  let mockDb: { select: Mock; insert: Mock };

  /** Năm lần `db.select` theo thứ tự service gọi: đơn vị, NCC, khách, nhóm vật tư, rồi vật tư đã có. */
  const stubReferenceData = ({
    unitRows = [{ id: 'unit-id', code: 'CAI' }],
    supplierRows = [{ id: 'supplier-id', code: 'NCC1' }],
    customerRows = [{ id: 'customer-id', code: 'KH1' }],
    itemCategoryRows = [{ id: 'category-id', code: 'BULONG' }],
    existingItemRows = [] as { code: string; revision: string }[],
  } = {}) => {
    mockDb.select
      .mockReturnValueOnce(chainable(unitRows))
      .mockReturnValueOnce(chainable(supplierRows))
      .mockReturnValueOnce(chainable(customerRows))
      .mockReturnValueOnce(chainable(itemCategoryRows))
      .mockReturnValueOnce(chainable(existingItemRows));
  };

  const importErrorBody = async (file: Express.Multer.File) => {
    const failure: unknown = await service
      .importItems(file, userId)
      .catch((error: unknown) => error);
    return (failure as { getResponse: () => unknown }).getResponse() as {
      errorCode: string;
      message: string;
      details: { property: string; code: string; message: string }[];
    };
  };

  beforeEach(async () => {
    insertValues = vi.fn().mockResolvedValue(undefined);
    mockDb = {
      select: vi.fn(),
      insert: vi.fn(() => ({ values: insertValues })),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ItemsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(ItemsService);
  });

  describe('downloadImportTemplate', () => {
    it('streams the stored template with the xlsx type and the Vietnamese file name', async () => {
      const file = await service.downloadImportTemplate();

      expect(file).toBeInstanceOf(StreamableFile);
      expect(file.getHeaders()).toMatchObject({
        type: XLSX_MIME,
        disposition: `attachment; filename="${ITEM_IMPORT_TEMPLATE_DOWNLOAD_NAME}"`,
      });
    });

    it('serves a template whose header the importer accepts', async () => {
      const file = await service.downloadImportTemplate();
      const chunks: Buffer[] = [];
      for await (const chunk of file.getStream()) {
        chunks.push(chunk as Buffer);
      }

      const [header] = await readXlsxRows(
        Buffer.concat(chunks),
        ITEM_IMPORT_FIELDS.length,
      );

      expect(hasMatchingImportHeader(header.cells)).toBe(true);
    });
  });

  describe('file checks (E291, 400)', () => {
    const expectInvalidFile = async (
      file: Express.Multer.File | undefined,
      message: string,
    ) => {
      await expect(
        service.importItems(file as Express.Multer.File, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E291, message },
      });
      expect(mockDb.select).not.toHaveBeenCalled();
      expect(insertValues).not.toHaveBeenCalled();
    };

    it('rejects a request without a file', async () => {
      await expectInvalidFile(undefined, 'Thiếu file Excel');
    });

    it('rejects a file that is not .xlsx by its mime type', async () => {
      await expectInvalidFile(
        { mimetype: 'text/csv', buffer: Buffer.from('a,b') } as never,
        'Chỉ nhận file Excel .xlsx',
      );
    });

    it('rejects bytes that are not a workbook', async () => {
      await expectInvalidFile(
        { mimetype: XLSX_MIME, buffer: Buffer.from('not a zip') } as never,
        'Không đọc được file Excel',
      );
    });

    it('rejects a header that differs from the template', async () => {
      const renamed = [...headerCells];
      renamed[0] = 'Mã hàng';

      await expectInvalidFile(
        await xlsxFile([validRow('BL-01')], renamed),
        'Tiêu đề cột không khớp file mẫu, hãy tải lại file mẫu',
      );
    });

    it('rejects a workbook with no row at all', async () => {
      const emptyWorkbook = new ExcelJS.Workbook();
      emptyWorkbook.addWorksheet('Trống');
      const buffer = Buffer.from(await emptyWorkbook.xlsx.writeBuffer());

      await expectInvalidFile(
        { mimetype: XLSX_MIME, buffer } as Express.Multer.File,
        'Tiêu đề cột không khớp file mẫu, hãy tải lại file mẫu',
      );
    });

    it('rejects a file with a header only', async () => {
      await expectInvalidFile(await xlsxFile([]), 'File không có dòng dữ liệu');
    });

    it(`rejects more than ${ITEM_IMPORT_MAX_ROWS} data rows`, async () => {
      const tooManyRows = Array.from(
        { length: ITEM_IMPORT_MAX_ROWS + 1 },
        (_, index) => validRow(`BL-${index}`),
      );

      await expectInvalidFile(
        await xlsxFile(tooManyRows),
        `Tối đa ${ITEM_IMPORT_MAX_ROWS} dòng mỗi lần nhập`,
      );
    });
  });

  describe('a clean file', () => {
    it('inserts every row as a SUPPLY item with the ids resolved from the codes', async () => {
      stubReferenceData();
      const file = await xlsxFile([
        validRow('BL-01', {
          'Phiên bản': 'R02',
          'Mã nhà cung cấp': 'NCC1',
          'Mã khách hàng': 'KH1',
          'Mã nhóm vật tư': 'BULONG',
          'Định mức tồn tối thiểu': 5,
          'Mác vật tư': 'SS400',
        }),
        validRow('BL-02'),
      ]);

      await service.importItems(file, userId);

      expect(mockDb.insert).toHaveBeenCalledWith(items);
      const [insertedItems] = insertValues.mock.calls[0] as [
        Record<string, unknown>[],
      ];
      expect(insertedItems).toHaveLength(2);
      expect(insertedItems[0]).toMatchObject({
        code: 'BL-01',
        revision: 'R02',
        name: 'Vật tư BL-01',
        type: ItemType.SUPPLY,
        unitId: 'unit-id',
        supplierId: 'supplier-id',
        customerId: 'customer-id',
        itemCategoryId: 'category-id',
        minStock: 5,
        supplyGrade: 'SS400',
        createdBy: userId,
      });
      expect(insertedItems[1]).toMatchObject({
        code: 'BL-02',
        type: ItemType.SUPPLY,
        unitId: 'unit-id',
        createdBy: userId,
      });
      expect(insertedItems[1].supplierId).toBeUndefined();
      expect(insertedItems[1].revision).toBeUndefined();
    });

    it('allows the same code under a different revision of an existing item', async () => {
      stubReferenceData({
        existingItemRows: [{ code: 'BL-01', revision: 'R01' }],
      });

      await service.importItems(
        await xlsxFile([validRow('BL-01', { 'Phiên bản': 'R02' })]),
        userId,
      );

      expect(insertValues).toHaveBeenCalledTimes(1);
    });
  });

  describe('row errors (E292, 422): all or nothing', () => {
    it('lists every bad row sorted by row number and inserts nothing, good rows included', async () => {
      stubReferenceData();
      const file = await xlsxFile([
        validRow('OK-01'),
        validRow('BL-02', { 'Mã đơn vị tính': 'KHONG-CO' }),
        { 'Mã vật tư': '', 'Tên vật tư': 'Thiếu mã', 'Mã đơn vị tính': 'CAI' },
        validRow('BL-04', {
          'Mã nhà cung cấp': 'KHONG-CO',
          'Mã khách hàng': 'KHONG-CO',
          'Mã nhóm vật tư': 'KHONG-CO',
        }),
      ]);

      const body = await importErrorBody(file);

      expect(body.errorCode).toBe(ErrorCode.E292);
      expect(body.message).toBe('File có 5 lỗi, chưa có vật tư nào được nhập');
      expect(body.details).toEqual([
        {
          property: 'Dòng 3 - Mã đơn vị tính',
          code: 'not_found',
          message: 'Không tồn tại',
        },
        {
          property: 'Dòng 4 - Mã vật tư',
          code: 'required',
          message: 'Không được để trống',
        },
        {
          property: 'Dòng 5 - Mã nhà cung cấp',
          code: 'not_found',
          message: 'Không tồn tại',
        },
        {
          property: 'Dòng 5 - Mã khách hàng',
          code: 'not_found',
          message: 'Không tồn tại',
        },
        {
          property: 'Dòng 5 - Mã nhóm vật tư',
          code: 'not_found',
          message: 'Không tồn tại',
        },
      ]);
      expect(insertValues).not.toHaveBeenCalled();
    });

    it('answers with status 422', async () => {
      stubReferenceData({ unitRows: [] });

      await expect(
        service.importItems(await xlsxFile([validRow('BL-01')]), userId),
      ).rejects.toMatchObject({ status: HttpStatus.UNPROCESSABLE_ENTITY });
    });

    it('flags a code and revision that already exist, with a blank revision meaning R01', async () => {
      stubReferenceData({
        existingItemRows: [{ code: 'BL-01', revision: 'R01' }],
      });

      const body = await importErrorBody(await xlsxFile([validRow('BL-01')]));

      expect(body.details).toEqual([
        {
          property: 'Dòng 2 - Mã vật tư',
          code: 'duplicate',
          message: 'Mã vật tư và phiên bản đã tồn tại trong hệ thống',
        },
      ]);
    });

    it('flags a repeated code and revision inside the file against its first row', async () => {
      stubReferenceData();

      const body = await importErrorBody(
        await xlsxFile([
          validRow('BL-01'),
          validRow('BL-02'),
          validRow('BL-01', { 'Phiên bản': 'R01' }),
        ]),
      );

      expect(body.details).toEqual([
        {
          property: 'Dòng 4 - Mã vật tư',
          code: 'duplicate',
          message: 'Trùng mã vật tư và phiên bản với dòng 2',
        },
      ]);
    });

    it('reports a cell error of one row and a lookup error of another in row order', async () => {
      stubReferenceData();

      const body = await importErrorBody(
        await xlsxFile([
          validRow('BL-01', { 'Mã đơn vị tính': 'KHONG-CO' }),
          validRow('BL-02', { 'Định mức tồn tối thiểu': -3 }),
        ]),
      );

      expect(body.details.map((detail) => detail.property)).toEqual([
        'Dòng 2 - Mã đơn vị tính',
        'Dòng 3 - Định mức tồn tối thiểu',
      ]);
    });
  });

  describe('insert race', () => {
    it('turns a unique violation into 409 E008', async () => {
      stubReferenceData();
      insertValues.mockRejectedValue(postgresError('23505'));

      await expect(
        service.importItems(await xlsxFile([validRow('BL-01')]), userId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E008 },
      });
    });

    it('rethrows any other database error untouched', async () => {
      stubReferenceData();
      const failure = new Error('connection lost');
      insertValues.mockRejectedValue(failure);

      await expect(
        service.importItems(await xlsxFile([validRow('BL-01')]), userId),
      ).rejects.toBe(failure);
    });
  });
});
