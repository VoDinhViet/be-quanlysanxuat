import { getDecimalNumFmt } from '../../common/utils/excel.js';
import {
  OqcDisposition,
  QualityInspectionDecision,
  QualityInspectionStatus,
} from '../../database/schemas/index.js';
import { OQC_EXPORT_COLUMNS, OqcExport } from './oqc.export.js';

const exportedOqc = (overrides: Partial<OqcExport> = {}): OqcExport => ({
  code: 'OQC-2026-00001',
  jobCode: 'JOB-2026-0001',
  orderCode: 'SO-2026-0001',
  buyerPoNo: 'PO-KH-01',
  operationCode: 'OP-10',
  operationName: 'Lắp ráp',
  itemCode: 'FG-001',
  itemRevision: 'A',
  itemName: 'Bàn làm việc',
  bomItemCode: 'BOM-001',
  bomItemName: 'Khung bàn',
  unitName: 'Cái',
  quantity: 12.5,
  inspectionDate: new Date('2026-12-01T20:30:00Z'),
  result: QualityInspectionDecision.PASS,
  disposition: null,
  status: QualityInspectionStatus.COMPLETED,
  note: 'Ghi chú',
  creatorName: 'Người tạo',
  createdAt: new Date('2026-11-30T17:05:00Z'),
  ...overrides,
});

const cellOf = (header: string, oqc: OqcExport) =>
  OQC_EXPORT_COLUMNS.find((column) => column.header === header)?.value(oqc);

describe('OQC_EXPORT_COLUMNS', () => {
  it('keeps the column order of the Excel file', () => {
    expect(OQC_EXPORT_COLUMNS.map((column) => column.header)).toEqual([
      'Mã OQC',
      'Mã LSX',
      'Mã đơn hàng',
      'Số PO',
      'Mã công đoạn',
      'Tên công đoạn',
      'Mã thành phẩm',
      'Phiên bản (Rev)',
      'Tên thành phẩm',
      'Mã BOM item',
      'Tên BOM item',
      'Đơn vị tính',
      'Số lượng',
      'Ngày kiểm',
      'Kết quả',
      'Hướng xử lý',
      'Trạng thái',
      'Ghi chú',
      'Người tạo',
      'Ngày tạo',
    ]);
  });

  it('maps the plain fields to their columns', () => {
    const oqc = exportedOqc();

    expect(cellOf('Mã OQC', oqc)).toBe('OQC-2026-00001');
    expect(cellOf('Mã LSX', oqc)).toBe('JOB-2026-0001');
    expect(cellOf('Mã đơn hàng', oqc)).toBe('SO-2026-0001');
    expect(cellOf('Số PO', oqc)).toBe('PO-KH-01');
    expect(cellOf('Mã công đoạn', oqc)).toBe('OP-10');
    expect(cellOf('Tên công đoạn', oqc)).toBe('Lắp ráp');
    expect(cellOf('Mã thành phẩm', oqc)).toBe('FG-001');
    expect(cellOf('Phiên bản (Rev)', oqc)).toBe('A');
    expect(cellOf('Tên thành phẩm', oqc)).toBe('Bàn làm việc');
    expect(cellOf('Mã BOM item', oqc)).toBe('BOM-001');
    expect(cellOf('Tên BOM item', oqc)).toBe('Khung bàn');
    expect(cellOf('Đơn vị tính', oqc)).toBe('Cái');
    expect(cellOf('Số lượng', oqc)).toBe(12.5);
    expect(cellOf('Ghi chú', oqc)).toBe('Ghi chú');
    expect(cellOf('Người tạo', oqc)).toBe('Người tạo');
  });

  it('keeps null for an OQC without order, PO, note or creator', () => {
    const oqc = exportedOqc({
      orderCode: null,
      buyerPoNo: null,
      note: null,
      creatorName: null,
    });

    expect(cellOf('Mã đơn hàng', oqc)).toBeNull();
    expect(cellOf('Số PO', oqc)).toBeNull();
    expect(cellOf('Ghi chú', oqc)).toBeNull();
    expect(cellOf('Người tạo', oqc)).toBeNull();
  });

  it('formats the dates in Vietnam time, not UTC', () => {
    const oqc = exportedOqc();

    expect(cellOf('Ngày kiểm', oqc)).toBe('02/12/2026 03:30');
    expect(cellOf('Ngày tạo', oqc)).toBe('01/12/2026 00:05');
  });

  it('formats the quantity with up to four decimals', () => {
    const quantityColumn = OQC_EXPORT_COLUMNS.find(
      (column) => column.header === 'Số lượng',
    );

    expect(quantityColumn?.numFmt).toBe(getDecimalNumFmt);
  });

  describe('result column', () => {
    it.each([
      [QualityInspectionDecision.PASS, 'PASS'],
      [QualityInspectionDecision.FAIL, 'FAIL'],
      [QualityInspectionDecision.PENDING, ''],
      [QualityInspectionDecision.HOLD, ''],
      [QualityInspectionDecision.PARTIAL, ''],
    ])('labels %s as "%s"', (result, label) => {
      expect(cellOf('Kết quả', exportedOqc({ result }))).toBe(label);
    });

    it('is empty for an OQC that has not been inspected', () => {
      expect(cellOf('Kết quả', exportedOqc({ result: null }))).toBeNull();
    });
  });

  describe('disposition column', () => {
    it.each([
      [OqcDisposition.ACCEPT, 'Chấp nhận đặc biệt'],
      [OqcDisposition.REWORK, 'Trả xưởng sửa lại'],
      [OqcDisposition.SCRAP, 'Loại bỏ (Scrap)'],
      [OqcDisposition.SORT, 'Sàng lọc'],
    ])('labels %s as "%s"', (disposition, label) => {
      expect(cellOf('Hướng xử lý', exportedOqc({ disposition }))).toBe(label);
    });

    it('is empty without a disposition', () => {
      expect(
        cellOf('Hướng xử lý', exportedOqc({ disposition: null })),
      ).toBeNull();
    });
  });

  describe('status column', () => {
    it.each([
      [QualityInspectionStatus.DRAFT, 'Chờ kiểm'],
      [QualityInspectionStatus.PENDING, 'FAIL - chờ xử lý'],
      [QualityInspectionStatus.IN_PROGRESS, 'Đang rework'],
      [QualityInspectionStatus.COMPLETED, 'Đã QC'],
      [QualityInspectionStatus.CANCELLED, 'Đã huỷ'],
    ])('labels %s as "%s"', (status, label) => {
      expect(cellOf('Trạng thái', exportedOqc({ status }))).toBe(label);
    });
  });
});
