import {
  InventoryDocumentStatus,
  InventoryIssueType,
} from '../../database/schemas/index.js';
import {
  INVENTORY_ISSUE_EXPORT_COLUMNS,
  InventoryIssueExport,
} from './inventory-issues.export.js';

const exportedIssue = (
  overrides: Partial<InventoryIssueExport> = {},
): InventoryIssueExport => ({
  code: 'PXK-2026-0001',
  requisitionCode: 'MR-2026-0001',
  outboundOrderCode: null,
  customerName: null,
  issueDate: new Date('2026-12-01T20:00:00Z'),
  issueType: InventoryIssueType.PRODUCTION,
  departmentName: 'Xưởng 1',
  poOrReason: 'PO-1',
  productionJobCode: 'JOB-1',
  productionOrderCode: 'LSX-1',
  status: InventoryDocumentStatus.DRAFT,
  creatorName: 'Người lập',
  ...overrides,
});

const cellOf = (header: string, issue: InventoryIssueExport) =>
  INVENTORY_ISSUE_EXPORT_COLUMNS.find(
    (column) => column.header === header,
  )?.value(issue);

describe('INVENTORY_ISSUE_EXPORT_COLUMNS', () => {
  it('keeps the column order of the Excel file', () => {
    expect(
      INVENTORY_ISSUE_EXPORT_COLUMNS.map((column) => column.header),
    ).toEqual([
      'Mã phiếu xuất',
      'Phiếu lãnh',
      'Mã DO',
      'Khách hàng',
      'Thời gian xuất',
      'Loại xuất',
      'Bộ phận',
      'PO / Lý do',
      'Job',
      'LSX',
      'Trạng thái',
      'Người tạo',
    ]);
  });

  it('maps the plain fields of an issue to their columns', () => {
    const issue = exportedIssue({
      outboundOrderCode: 'DO-1',
      customerName: 'Khách A',
    });

    expect(cellOf('Mã phiếu xuất', issue)).toBe('PXK-2026-0001');
    expect(cellOf('Phiếu lãnh', issue)).toBe('MR-2026-0001');
    expect(cellOf('Mã DO', issue)).toBe('DO-1');
    expect(cellOf('Khách hàng', issue)).toBe('Khách A');
    expect(cellOf('Bộ phận', issue)).toBe('Xưởng 1');
    expect(cellOf('PO / Lý do', issue)).toBe('PO-1');
    expect(cellOf('Job', issue)).toBe('JOB-1');
    expect(cellOf('LSX', issue)).toBe('LSX-1');
    expect(cellOf('Người tạo', issue)).toBe('Người lập');
  });

  it('keeps empty links as null cells', () => {
    const issue = exportedIssue({
      requisitionCode: null,
      departmentName: null,
      productionJobCode: null,
      productionOrderCode: null,
      poOrReason: null,
      creatorName: null,
    });

    expect(cellOf('Phiếu lãnh', issue)).toBeNull();
    expect(cellOf('Bộ phận', issue)).toBeNull();
    expect(cellOf('Job', issue)).toBeNull();
    expect(cellOf('LSX', issue)).toBeNull();
    expect(cellOf('PO / Lý do', issue)).toBeNull();
    expect(cellOf('Người tạo', issue)).toBeNull();
  });

  it('shows the issue date as the Vietnam calendar day', () => {
    // 20h UTC ngày 01/12 đã sang ngày 02/12 giờ Việt Nam.
    const issue = exportedIssue({
      issueDate: new Date('2026-12-01T20:00:00Z'),
    });

    expect(cellOf('Thời gian xuất', issue)).toBe('02/12/2026');
  });

  it.each([
    [InventoryIssueType.PRODUCTION, 'Sản xuất'],
    [InventoryIssueType.SALES, 'Bán hàng'],
    [InventoryIssueType.RETURN, 'Trả hàng'],
  ] as const)('labels issue type %s as %s', (issueType, label) => {
    expect(cellOf('Loại xuất', exportedIssue({ issueType }))).toBe(label);
  });

  it.each([
    [InventoryDocumentStatus.DRAFT, 'Nháp'],
    [InventoryDocumentStatus.POSTED, 'Đã xuất kho'],
    [InventoryDocumentStatus.CANCELLED, 'Đã huỷ'],
  ] as const)('labels status %s as %s', (status, label) => {
    expect(cellOf('Trạng thái', exportedIssue({ status }))).toBe(label);
  });
});
