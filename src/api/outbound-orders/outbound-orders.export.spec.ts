import { getDecimalNumFmt } from '../../common/utils/excel.js';
import {
  FulfillmentType,
  OutboundOrderInvoiceStatus,
  OutboundOrderStatus,
} from '../../database/schemas/index.js';
import {
  OUTBOUND_ORDER_EXPORT_COLUMNS,
  OutboundOrderExport,
} from './outbound-orders.export.js';

const exportedOrder = (
  overrides: Partial<OutboundOrderExport> = {},
): OutboundOrderExport => ({
  code: 'DO-261130-001',
  customerName: 'Khách A',
  customerCode: 'KH001',
  fulfillmentDate: new Date('2026-12-10T00:00:00Z'),
  fulfillmentType: FulfillmentType.STANDARD,
  status: OutboundOrderStatus.DRAFT,
  invoiceStatus: OutboundOrderInvoiceStatus.NOT_ISSUED,
  invoiceNo: null,
  invoiceDate: null,
  orderCodes: ['SO0001'],
  buyerPoNos: ['PO-1'],
  totalQuantity: 12.5,
  note: null,
  creatorName: 'Người lập',
  createdAt: new Date('2026-12-01T20:00:00Z'),
  ...overrides,
});

const cellOf = (header: string, exportedOrder: OutboundOrderExport) => {
  const column = OUTBOUND_ORDER_EXPORT_COLUMNS.find(
    (candidate) => candidate.header === header,
  );
  return column?.value(exportedOrder);
};

describe('OUTBOUND_ORDER_EXPORT_COLUMNS', () => {
  it('keeps the column order of the Excel file', () => {
    expect(
      OUTBOUND_ORDER_EXPORT_COLUMNS.map((column) => column.header),
    ).toEqual([
      'Mã DO',
      'Khách hàng',
      'Mã khách hàng',
      'Ngày giao',
      'Hình thức giao',
      'Trạng thái',
      'Trạng thái hóa đơn',
      'Số hóa đơn',
      'Ngày xuất hóa đơn',
      'Mã đơn hàng nguồn',
      'Số PO',
      'Tổng SL giao',
      'Ghi chú',
      'Người tạo',
      'Ngày tạo',
    ]);
  });

  it.each([
    [OutboundOrderStatus.DRAFT, 'Nháp'],
    [OutboundOrderStatus.PENDING_APPROVAL, 'Chờ duyệt'],
    [OutboundOrderStatus.PENDING_DELIVERY, 'Chờ xuất kho'],
    [OutboundOrderStatus.DELIVERED, 'Đã giao'],
    [OutboundOrderStatus.CANCELLED, 'Đã hủy'],
    [OutboundOrderStatus.REJECTED, 'Bị từ chối'],
  ])('labels status %s as "%s"', (status, label) => {
    expect(cellOf('Trạng thái', exportedOrder({ status }))).toBe(label);
  });

  it.each([
    [FulfillmentType.STANDARD, 'Giao tận nơi'],
    [FulfillmentType.EXPRESS, 'Giao nhanh'],
    [FulfillmentType.PICKUP, 'Khách tự đến lấy'],
  ])('labels fulfillment type %s as "%s"', (fulfillmentType, label) => {
    expect(cellOf('Hình thức giao', exportedOrder({ fulfillmentType }))).toBe(
      label,
    );
  });

  it.each([
    [OutboundOrderInvoiceStatus.NOT_ISSUED, 'Chưa xuất'],
    [OutboundOrderInvoiceStatus.ISSUED, 'Đã xuất'],
  ])('labels invoice status %s as "%s"', (invoiceStatus, label) => {
    expect(cellOf('Trạng thái hóa đơn', exportedOrder({ invoiceStatus }))).toBe(
      label,
    );
  });

  it('formats the dates in Vietnam time', () => {
    const invoicedOrder = exportedOrder({
      invoiceDate: new Date('2026-12-05T00:00:00Z'),
    });

    expect(cellOf('Ngày giao', invoicedOrder)).toBe('10/12/2026');
    expect(cellOf('Ngày xuất hóa đơn', invoicedOrder)).toBe('05/12/2026');
    expect(cellOf('Ngày tạo', invoicedOrder)).toBe('02/12/2026 03:00');
  });

  it('leaves the invoice cells empty before an invoice is saved', () => {
    expect(cellOf('Số hóa đơn', exportedOrder())).toBeNull();
    expect(cellOf('Ngày xuất hóa đơn', exportedOrder())).toBeNull();
  });

  it('joins the source order codes and customer POs, empty when there are none', () => {
    const merged = exportedOrder({
      orderCodes: ['SO0001', 'SO0002'],
      buyerPoNos: ['PO-1', 'PO-2'],
    });
    const empty = exportedOrder({ orderCodes: [], buyerPoNos: [] });

    expect(cellOf('Mã đơn hàng nguồn', merged)).toBe('SO0001, SO0002');
    expect(cellOf('Số PO', merged)).toBe('PO-1, PO-2');
    expect(cellOf('Mã đơn hàng nguồn', empty)).toBeNull();
    expect(cellOf('Số PO', empty)).toBeNull();
  });

  it('exports the quantity as a number with a thousands format', () => {
    const column = OUTBOUND_ORDER_EXPORT_COLUMNS.find(
      (candidate) => candidate.header === 'Tổng SL giao',
    );

    expect(cellOf('Tổng SL giao', exportedOrder())).toBe(12.5);
    expect(column?.numFmt).toBe(getDecimalNumFmt);
  });
});
