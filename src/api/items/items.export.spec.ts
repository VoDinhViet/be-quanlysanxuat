// Nạp trước `ItemRefResDto`: `item.res.dto` và `item-ref.res.dto` import vòng nhau, nạp `item.res.dto`
// trước thì `PickType` nhận class chưa khai báo.
import './dto/item-ref.res.dto.js';

import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import ExcelJS from 'exceljs';
import { vi, type Mock } from 'vitest';

import { XLSX_MIME } from '../../common/utils/excel.js';
import { ItemStatus, ItemType } from '../../database/schemas/index.js';
import { chainableMock } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { ITEM_EXPORT_COLUMNS, type ItemExport } from './items.export.js';
import { ItemsService } from './items.service.js';

const exportedItem: ItemExport = {
  code: 'BL-01',
  revision: 'R01',
  name: 'Bu lông',
  type: ItemType.SUPPLY,
  status: ItemStatus.INACTIVE,
  unitName: 'Cái',
  partnerName: null,
  supplierName: 'Nhà cung cấp A',
  itemCategoryName: null,
  minStock: 12.5,
  vatPercent: 10,
  supplyGrade: null,
  technicalStandard: null,
  dimensions: null,
  specificWeight: null,
  colorSurface: null,
  origin: null,
  leadTime: null,
  description: null,
  note: null,
  creatorName: 'Người tạo',
  // 17:30 UTC ngày 1 là 00:30 ngày 2 giờ Việt Nam.
  createdAt: new Date('2026-01-01T17:30:00Z'),
};

const columnValue = (header: string, item: ItemExport) =>
  ITEM_EXPORT_COLUMNS.find((column) => column.header === header)!.value(item);

describe('ITEM_EXPORT_COLUMNS', () => {
  it('labels the type and status in Vietnamese', () => {
    expect(columnValue('Loại', exportedItem)).toBe('Vật tư');
    expect(columnValue('Loại', { ...exportedItem, type: ItemType.FG })).toBe(
      'Thành phẩm',
    );
    expect(columnValue('Trạng thái', exportedItem)).toBe('Ngừng sử dụng');
    expect(
      columnValue('Trạng thái', {
        ...exportedItem,
        status: ItemStatus.ACTIVE,
      }),
    ).toBe('Đang sử dụng');
  });

  it('shows the creation time in Vietnam time', () => {
    expect(columnValue('Ngày tạo', exportedItem)).toBe('02/01/2026 00:30');
  });

  it('keeps blank references as null so the cell stays empty', () => {
    expect(columnValue('Khách hàng', exportedItem)).toBeNull();
    expect(columnValue('Nhà cung cấp', exportedItem)).toBe('Nhà cung cấp A');
  });
});

describe('ItemsService.exportItems', () => {
  let service: ItemsService;
  let mockDb: { select: Mock };

  beforeEach(async () => {
    mockDb = { select: chainableMock([exportedItem]) };
    const moduleRef = await Test.createTestingModule({
      providers: [
        ItemsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(ItemsService);
  });

  const readWorkbook = async (reqDto: object) => {
    const file = await service.exportItems(reqDto);
    const chunks: Buffer[] = [];
    for await (const chunk of file.getStream()) {
      chunks.push(chunk as Buffer);
    }
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.concat(chunks) as unknown as ArrayBuffer);
    return { file, worksheet: workbook.worksheets[0] };
  };

  it('answers an xlsx attachment named hang-hoa-<timestamp>.xlsx', async () => {
    const { file } = await readWorkbook({});

    const headers = file.getHeaders();
    expect(headers.type).toBe(XLSX_MIME);
    expect(headers.disposition).toMatch(
      /^attachment; filename="hang-hoa-.+\.xlsx"$/,
    );
  });

  it('writes the header row and one row per item', async () => {
    const { worksheet } = await readWorkbook({});

    expect(worksheet.name).toBe('Hàng hoá');
    expect(worksheet.rowCount).toBe(2);
    expect(worksheet.getRow(1).values).toEqual(
      expect.arrayContaining(['Mã hàng hoá', 'Phiên bản', 'Người tạo']),
    );
    const itemRow = worksheet.getRow(2);
    expect(itemRow.getCell(1).value).toBe('BL-01');
    expect(itemRow.getCell(4).value).toBe('Vật tư');
    expect(itemRow.getCell(5).value).toBe('Ngừng sử dụng');
    expect(itemRow.getCell(8).value).toBe('Nhà cung cấp A');
    expect(itemRow.getCell(10).value).toBe(12.5);
  });

  it('writes only the header when no item matches', async () => {
    mockDb.select = chainableMock([]);

    const { worksheet } = await readWorkbook({});

    expect(worksheet.rowCount).toBe(1);
  });
});
