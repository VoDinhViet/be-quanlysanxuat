import {
  Currency,
  PaymentRequestStatus,
} from '../../database/schemas/index.js';
import {
  PAYMENT_REQUEST_EXPORT_COLUMNS,
  PaymentRequestExport,
} from './payment-requests.export.js';

const exportedPaymentRequest = (
  overrides: Partial<PaymentRequestExport> = {},
): PaymentRequestExport => ({
  code: 'YCTT-00001',
  poCode: 'DMH-00001',
  supplier: { name: 'Nhà cung cấp A', code: 'NCC001' },
  requestedAmount: 16000,
  extraCost: 0,
  extraCostNote: null,
  dueDate: new Date('2026-12-30T00:00:00Z'),
  status: PaymentRequestStatus.DRAFT,
  paidAt: null,
  cancellationReason: null,
  supplierInvoiceNo: null,
  currency: Currency.VND,
  isUrgent: false,
  note: null,
  creatorName: 'Người lập',
  createdAt: new Date('2026-11-30T20:00:00Z'),
  ...overrides,
});

const columnOf = (header: string) => {
  const column = PAYMENT_REQUEST_EXPORT_COLUMNS.find(
    (candidate) => candidate.header === header,
  );
  if (!column) {
    throw new Error(`no column ${header}`);
  }
  return column;
};

const cellOf = (header: string, paymentRequest: PaymentRequestExport) =>
  columnOf(header).value(paymentRequest);

describe('PAYMENT_REQUEST_EXPORT_COLUMNS', () => {
  it('keeps the column order of the Excel file', () => {
    expect(
      PAYMENT_REQUEST_EXPORT_COLUMNS.map((column) => column.header),
    ).toEqual([
      'Mã YCTT',
      'Mã PO',
      'Nhà cung cấp',
      'Mã NCC',
      'Số hóa đơn',
      'Tiền tệ',
      'Giá trị thanh toán',
      'Chi phí phát sinh',
      'Lý do phát sinh',
      'Hạn thanh toán',
      'Mức độ',
      'Trạng thái',
      'Ngày đã thanh toán',
      'Lý do huỷ',
      'Ghi chú',
      'Người tạo',
      'Ngày tạo',
    ]);
  });

  it('writes the codes, supplier, amounts and creator as they are', () => {
    const paymentRequest = exportedPaymentRequest({
      supplierInvoiceNo: 'HD-1',
      extraCost: -1000,
      extraCostNote: 'Giảm trừ',
    });

    expect(cellOf('Mã YCTT', paymentRequest)).toBe('YCTT-00001');
    expect(cellOf('Mã PO', paymentRequest)).toBe('DMH-00001');
    expect(cellOf('Nhà cung cấp', paymentRequest)).toBe('Nhà cung cấp A');
    expect(cellOf('Mã NCC', paymentRequest)).toBe('NCC001');
    expect(cellOf('Số hóa đơn', paymentRequest)).toBe('HD-1');
    expect(cellOf('Giá trị thanh toán', paymentRequest)).toBe(16000);
    expect(cellOf('Chi phí phát sinh', paymentRequest)).toBe(-1000);
    expect(cellOf('Lý do phát sinh', paymentRequest)).toBe('Giảm trừ');
    expect(cellOf('Người tạo', paymentRequest)).toBe('Người lập');
  });

  it('labels a negative extra cost as a deduction through the number format', () => {
    const { numFmt } = columnOf('Chi phí phát sinh');

    expect(numFmt?.(-1000)).toContain('Giảm trừ');
  });

  it('leaves the extra cost note empty when there is none', () => {
    expect(
      cellOf(
        'Lý do phát sinh',
        exportedPaymentRequest({ extraCostNote: null }),
      ),
    ).toBe('');
    expect(
      cellOf(
        'Lý do phát sinh',
        exportedPaymentRequest({ extraCostNote: undefined }),
      ),
    ).toBe('');
  });

  it.each([
    [false, 'Bình thường'],
    [true, 'Gấp'],
  ])('writes urgency %s as %s', (isUrgent, label) => {
    expect(cellOf('Mức độ', exportedPaymentRequest({ isUrgent }))).toBe(label);
  });

  it.each([
    [PaymentRequestStatus.DRAFT, 'Nháp'],
    [PaymentRequestStatus.PENDING, 'Chờ thanh toán'],
    [PaymentRequestStatus.REJECTED, 'Bị từ chối'],
    [PaymentRequestStatus.PAID, 'Đã thanh toán'],
    [PaymentRequestStatus.CANCELLED, 'Đã hủy'],
  ])('writes the %s status as %s', (status, label) => {
    expect(cellOf('Trạng thái', exportedPaymentRequest({ status }))).toBe(
      label,
    );
  });

  it('writes dates in Vietnam time', () => {
    const paymentRequest = exportedPaymentRequest({
      paidAt: new Date('2026-12-02T18:30:00Z'),
    });

    expect(cellOf('Hạn thanh toán', paymentRequest)).toBe('30/12/2026');
    expect(cellOf('Ngày đã thanh toán', paymentRequest)).toBe(
      '03/12/2026 01:30',
    );
    expect(cellOf('Ngày tạo', paymentRequest)).toBe('01/12/2026 03:00');
  });

  it('leaves the payment date empty while unpaid', () => {
    expect(cellOf('Ngày đã thanh toán', exportedPaymentRequest())).toBe('');
  });

  it('passes nullable columns through as null', () => {
    const paymentRequest = exportedPaymentRequest({ creatorName: null });

    expect(cellOf('Số hóa đơn', paymentRequest)).toBeNull();
    expect(cellOf('Lý do huỷ', paymentRequest)).toBeNull();
    expect(cellOf('Ghi chú', paymentRequest)).toBeNull();
    expect(cellOf('Người tạo', paymentRequest)).toBeNull();
  });
});
