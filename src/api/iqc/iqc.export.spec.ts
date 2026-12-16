import { getDecimalNumFmt } from '../../common/utils/excel.js';
import { buildXlsxBuffer, readXlsxRows } from '../../common/utils/excel.js';
import {
  IqcDisposition,
  QualityInspectionDecision,
  QualityInspectionStatus,
} from '../../database/schemas/index.js';
import { IQC_EXPORT_COLUMNS, IqcExport } from './iqc.export.js';

const exportedIqc = (overrides: Partial<IqcExport> = {}): IqcExport => ({
  code: 'IQC-2026-00001',
  supplierName: 'NCC A',
  customerName: 'Khách A',
  itemCode: 'VT-1',
  itemName: 'Vật tư 1',
  unitName: 'Cái',
  quantity: 1250.5,
  inspectionDate: new Date('2026-12-01T20:00:00Z'),
  result: QualityInspectionDecision.PASS,
  disposition: null,
  status: QualityInspectionStatus.COMPLETED,
  reason: null,
  note: null,
  creatorName: 'Người lập',
  createdAt: new Date('2026-12-01T20:30:00Z'),
  ...overrides,
});

const cellOf = (header: string, iqc: IqcExport) =>
  IQC_EXPORT_COLUMNS.find((column) => column.header === header)?.value(iqc);

describe('IQC_EXPORT_COLUMNS', () => {
  it('keeps the column order of the Excel file', () => {
    expect(IQC_EXPORT_COLUMNS.map((column) => column.header)).toEqual([
      'Mã IQC',
      'Nhà cung cấp',
      'Khách hàng',
      'Mã vật tư',
      'Tên vật tư',
      'Đơn vị tính',
      'Số lượng',
      'Ngày kiểm',
      'Kết quả',
      'Hướng xử lý',
      'Trạng thái',
      'Lý do',
      'Ghi chú',
      'Người tạo',
      'Ngày tạo',
    ]);
  });

  it('maps the plain fields of an inspection to their columns', () => {
    const iqc = exportedIqc({ reason: 'Lỗi bề mặt', note: 'Ghi chú 1' });

    expect(cellOf('Mã IQC', iqc)).toBe('IQC-2026-00001');
    expect(cellOf('Nhà cung cấp', iqc)).toBe('NCC A');
    expect(cellOf('Khách hàng', iqc)).toBe('Khách A');
    expect(cellOf('Mã vật tư', iqc)).toBe('VT-1');
    expect(cellOf('Tên vật tư', iqc)).toBe('Vật tư 1');
    expect(cellOf('Đơn vị tính', iqc)).toBe('Cái');
    expect(cellOf('Số lượng', iqc)).toBe(1250.5);
    expect(cellOf('Lý do', iqc)).toBe('Lỗi bề mặt');
    expect(cellOf('Ghi chú', iqc)).toBe('Ghi chú 1');
    expect(cellOf('Người tạo', iqc)).toBe('Người lập');
  });

  it('keeps empty links as null cells', () => {
    const iqc = exportedIqc({
      supplierName: null,
      customerName: null,
      reason: null,
      note: null,
      creatorName: null,
      result: null,
      disposition: null,
    });

    expect(cellOf('Nhà cung cấp', iqc)).toBeNull();
    expect(cellOf('Khách hàng', iqc)).toBeNull();
    expect(cellOf('Lý do', iqc)).toBeNull();
    expect(cellOf('Ghi chú', iqc)).toBeNull();
    expect(cellOf('Người tạo', iqc)).toBeNull();
    expect(cellOf('Kết quả', iqc)).toBeNull();
    expect(cellOf('Hướng xử lý', iqc)).toBeNull();
  });

  it('shows the dates as Vietnam local time', () => {
    // 20h UTC ngày 01/12 đã là 03h ngày 02/12 giờ Việt Nam.
    const iqc = exportedIqc({
      inspectionDate: new Date('2026-12-01T20:00:00Z'),
      createdAt: new Date('2026-12-31T17:05:00Z'),
    });

    expect(cellOf('Ngày kiểm', iqc)).toBe('02/12/2026 03:00');
    expect(cellOf('Ngày tạo', iqc)).toBe('01/01/2027 00:05');
  });

  it('formats the quantity with up to four decimals and a thousands separator', () => {
    const quantityColumn = IQC_EXPORT_COLUMNS.find(
      (column) => column.header === 'Số lượng',
    );

    expect(quantityColumn?.numFmt).toBe(getDecimalNumFmt);
  });

  it.each([
    [QualityInspectionDecision.PASS, 'PASS'],
    [QualityInspectionDecision.FAIL, 'FAIL'],
    [QualityInspectionDecision.PENDING, ''],
    [QualityInspectionDecision.HOLD, ''],
    [QualityInspectionDecision.PARTIAL, ''],
  ] as const)('labels result %s as "%s"', (result, label) => {
    expect(cellOf('Kết quả', exportedIqc({ result }))).toBe(label);
  });

  it.each([
    [IqcDisposition.CONCESSION, 'Chấp nhận đặc biệt'],
    [IqcDisposition.SORT, 'Phân loại'],
    [IqcDisposition.RETURN, 'Trả NCC'],
  ] as const)('labels disposition %s as %s', (disposition, label) => {
    expect(cellOf('Hướng xử lý', exportedIqc({ disposition }))).toBe(label);
  });

  it.each([
    [QualityInspectionStatus.DRAFT, 'Chưa kiểm'],
    [QualityInspectionStatus.PENDING, 'Chờ xử lý'],
    [QualityInspectionStatus.IN_PROGRESS, 'Chờ trả NCC'],
    [QualityInspectionStatus.COMPLETED, 'Hoàn thành'],
    [QualityInspectionStatus.CANCELLED, 'Đã huỷ'],
  ] as const)('labels status %s as %s', (status, label) => {
    expect(cellOf('Trạng thái', exportedIqc({ status }))).toBe(label);
  });

  it('writes a workbook that reads back with the header and one line per inspection', async () => {
    const buffer = await buildXlsxBuffer('IQC', IQC_EXPORT_COLUMNS, [
      exportedIqc(),
      exportedIqc({
        code: 'IQC-2026-00002',
        supplierName: null,
        result: QualityInspectionDecision.FAIL,
        disposition: IqcDisposition.RETURN,
        status: QualityInspectionStatus.IN_PROGRESS,
        reason: 'Sai kích thước',
      }),
    ]);

    const lines = await readXlsxRows(buffer, IQC_EXPORT_COLUMNS.length);

    expect(lines).toHaveLength(3);
    expect(lines[0].cells).toEqual(
      IQC_EXPORT_COLUMNS.map((column) => column.header),
    );
    expect(lines[1].cells).toEqual([
      'IQC-2026-00001',
      'NCC A',
      'Khách A',
      'VT-1',
      'Vật tư 1',
      'Cái',
      '1250.5',
      '02/12/2026 03:00',
      'PASS',
      '',
      'Hoàn thành',
      '',
      '',
      'Người lập',
      '02/12/2026 03:30',
    ]);
    expect(lines[2].cells).toEqual(
      expect.arrayContaining([
        'IQC-2026-00002',
        'FAIL',
        'Trả NCC',
        'Chờ trả NCC',
        'Sai kích thước',
      ]),
    );
    expect(lines[2].cells[1]).toBe('');
  });
});
