import { ProductionOrderStatus } from '../../database/schemas/index.js';
import {
  PRODUCTION_ORDER_EXPORT_COLUMNS,
  ProductionOrderExport,
} from './production-orders.export.js';

const exportedProductionOrder = (
  overrides: Partial<ProductionOrderExport> = {},
): ProductionOrderExport => ({
  code: 'LSX0005',
  orderCode: 'SO-1',
  customerName: 'Khách A',
  orderDate: new Date('2026-11-01T20:00:00Z'),
  dueDate: new Date('2026-12-15T00:00:00Z'),
  status: ProductionOrderStatus.PENDING,
  note: 'Ghi chú đơn',
  productionOrderNote: 'Ghi chú LSX',
  creatorName: 'Lan',
  createdAt: new Date('2026-11-02T20:30:00Z'),
  ...overrides,
});

const cellOf = (header: string, productionOrder: ProductionOrderExport) =>
  PRODUCTION_ORDER_EXPORT_COLUMNS.find(
    (column) => column.header === header,
  )?.value(productionOrder);

describe('PRODUCTION_ORDER_EXPORT_COLUMNS', () => {
  it('keeps the column order of the Excel file', () => {
    expect(
      PRODUCTION_ORDER_EXPORT_COLUMNS.map((column) => column.header),
    ).toEqual([
      'Mã LSX',
      'Mã đơn hàng',
      'Khách hàng',
      'Ngày đặt',
      'Ngày giao yêu cầu',
      'Trạng thái',
      'Ghi chú đơn hàng',
      'Ghi chú LSX',
      'Người tạo',
      'Ngày tạo',
    ]);
  });

  it('maps the plain fields of an LSX to their columns', () => {
    const productionOrder = exportedProductionOrder();

    expect(cellOf('Mã LSX', productionOrder)).toBe('LSX0005');
    expect(cellOf('Mã đơn hàng', productionOrder)).toBe('SO-1');
    expect(cellOf('Khách hàng', productionOrder)).toBe('Khách A');
    expect(cellOf('Ghi chú đơn hàng', productionOrder)).toBe('Ghi chú đơn');
    expect(cellOf('Ghi chú LSX', productionOrder)).toBe('Ghi chú LSX');
    expect(cellOf('Người tạo', productionOrder)).toBe('Lan');
  });

  it('keeps null for the optional text fields', () => {
    const productionOrder = exportedProductionOrder({
      code: null,
      customerName: null,
      note: null,
      productionOrderNote: null,
      creatorName: null,
    });

    expect(cellOf('Mã LSX', productionOrder)).toBeNull();
    expect(cellOf('Khách hàng', productionOrder)).toBeNull();
    expect(cellOf('Ghi chú đơn hàng', productionOrder)).toBeNull();
    expect(cellOf('Ghi chú LSX', productionOrder)).toBeNull();
    expect(cellOf('Người tạo', productionOrder)).toBeNull();
  });

  it('shows dates in Vietnam time, rolling a late UTC evening into the next day', () => {
    const productionOrder = exportedProductionOrder();

    expect(cellOf('Ngày đặt', productionOrder)).toBe('02/11/2026');
    expect(cellOf('Ngày tạo', productionOrder)).toBe('03/11/2026 03:30');
  });

  it('leaves the due date blank when the order has none', () => {
    expect(
      cellOf('Ngày giao yêu cầu', exportedProductionOrder({ dueDate: null })),
    ).toBe('');
    expect(cellOf('Ngày giao yêu cầu', exportedProductionOrder())).toBe(
      '15/12/2026',
    );
  });

  it.each([
    [ProductionOrderStatus.PENDING, 'Chờ duyệt'],
    [ProductionOrderStatus.APPROVED, 'Đã duyệt'],
    [ProductionOrderStatus.COMPLETED, 'Hoàn thành'],
  ])('labels status %s as %s', (status, label) => {
    expect(cellOf('Trạng thái', exportedProductionOrder({ status }))).toBe(
      label,
    );
  });
});
