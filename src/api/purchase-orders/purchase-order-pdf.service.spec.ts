import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { formatDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { Currency, PaymentTerm } from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FormTemplateType } from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { PurchaseOrderPdfService } from './purchase-order-pdf.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

const purchaseOrderId = 'purchase-order-id';

const storedPurchaseOrder = (overrides: Record<string, unknown> = {}) => ({
  id: purchaseOrderId,
  code: 'DMH-2026-0001',
  orderDate: new Date('2026-12-01T03:00:00Z'),
  expectedDate: new Date('2026-12-20T03:00:00Z'),
  paymentTerm: PaymentTerm.NET_30,
  note: 'Giao giờ hành chính',
  currency: Currency.VND,
  exchangeRate: 1,
  otherCost: 500,
  advancePaymentAmount: 2000,
  supplier: {
    name: 'Công ty Thép A',
    address: '12 Lê Lợi, Quận 1',
    taxCode: '0312345678',
    phoneNumber: '0281234567',
    email: 'ncc@example.com',
  },
  quotation: {
    createdAt: new Date('2026-11-25T20:00:00Z'),
    approvedAt: new Date('2026-11-28T03:00:00Z'),
    creatorBy: { fullName: 'Người lập' },
    approverBy: { fullName: 'Người duyệt' },
  },
  ...overrides,
});

const orderLine = (overrides: Record<string, unknown> = {}) => ({
  item: { code: 'VT-1', name: 'Thép tấm' },
  unit: { name: 'Kg' },
  quantity: 10,
  unitPrice: 1000 as number | null,
  vatPercent: 10,
  quotationUnit: null as string | null,
  quotationQuantity: null as number | null,
  purchaseRequestCode: 'DXMH-2',
  ...overrides,
});

describe('PurchaseOrderPdfService', () => {
  let service: PurchaseOrderPdfService;
  let findPurchaseOrder: Mock;
  let renderPdf: Mock;
  let selectMock: Mock;
  const setReads = (lines: unknown[], representatives: unknown[] = []) => {
    selectMock
      .mockReset()
      .mockReturnValueOnce(chainable(lines))
      .mockReturnValueOnce(chainable(representatives));
  };

  const renderedContext = async () => {
    await service.exportPurchaseOrderPdf(purchaseOrderId);
    const [, context] = renderPdf.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    return context;
  };

  beforeEach(async () => {
    selectMock = vi.fn();
    setReads([orderLine()], [{ name: 'Anh Nam' }]);
    findPurchaseOrder = vi.fn().mockResolvedValue(storedPurchaseOrder());
    renderPdf = vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4'));
    const mockDb = {
      query: { purchaseOrders: { findFirst: findPurchaseOrder } },
      select: selectMock,
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseOrderPdfService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PdfRendererService, useValue: { render: renderPdf } },
      ],
    }).compile();
    service = moduleRef.get(PurchaseOrderPdfService);
  });

  it('rejects an unknown purchase order with 404 E121 and renders nothing', async () => {
    findPurchaseOrder.mockResolvedValue(undefined);

    await expect(
      service.exportPurchaseOrderPdf(purchaseOrderId),
    ).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      response: { errorCode: ErrorCode.E121 },
    });
    expect(renderPdf).not.toHaveBeenCalled();
  });

  it('throws an AppException so the filter can answer with the error code', async () => {
    findPurchaseOrder.mockResolvedValue(undefined);

    await expect(
      service.exportPurchaseOrderPdf(purchaseOrderId),
    ).rejects.toBeInstanceOf(AppException);
  });

  it('renders the purchase order template and answers a PDF attachment named after the code', async () => {
    const file = await service.exportPurchaseOrderPdf(purchaseOrderId);

    expect(renderPdf).toHaveBeenCalledWith(
      FormTemplateType.PURCHASE_ORDER,
      expect.any(Object),
    );
    const headers = file.getHeaders();
    expect(headers.type).toBe('application/pdf');
    expect(headers.disposition).toMatch(
      /^attachment; filename=".*DMH-2026-0001\.pdf"$/,
    );
  });

  it('prints the header, the supplier and the payment term label', async () => {
    const context = await renderedContext();

    expect(context).toMatchObject({
      code: 'DMH-2026-0001',
      order_date: '01/12/2026',
      expected_date: '20/12/2026',
      supplier_name: 'Công ty Thép A',
      supplier_address: '12 Lê Lợi, Quận 1',
      supplier_tax_code: '0312345678',
      supplier_phone: '0281234567',
      supplier_email: 'ncc@example.com',
      supplier_contact: 'Anh Nam',
      payment_term: 'Net 30 ngày',
      note: 'Giao giờ hành chính',
    });
  });

  it('prints blanks for what the order and the supplier do not have', async () => {
    findPurchaseOrder.mockResolvedValue(
      storedPurchaseOrder({
        expectedDate: null,
        paymentTerm: null,
        note: null,
        supplier: {
          name: 'Công ty B',
          address: 'Hà Nội',
          taxCode: null,
          phoneNumber: null,
          email: null,
        },
      }),
    );
    setReads([orderLine()], []);

    const context = await renderedContext();

    expect(context).toMatchObject({
      expected_date: '',
      payment_term: '',
      note: '',
      supplier_tax_code: '',
      supplier_phone: '',
      supplier_email: '',
      supplier_contact: '',
    });
  });

  it('prints the creator and approver of the source quotation with their dates in Vietnam time', async () => {
    const context = await renderedContext();

    expect(context).toMatchObject({
      creator_name: 'Người lập',
      creator_date: '26/11/2026',
      approver_name: 'Người duyệt',
      approver_date: '28/11/2026',
    });
  });

  it('leaves the signature boxes blank when the order has no quotation', async () => {
    findPurchaseOrder.mockResolvedValue(
      storedPurchaseOrder({ quotation: null }),
    );

    const context = await renderedContext();

    expect(context).toMatchObject({
      creator_name: '',
      creator_date: '',
      approver_name: '',
      approver_date: '',
    });
  });

  it('lists the lines in order with their line totals', async () => {
    setReads([
      orderLine(),
      orderLine({
        item: { code: 'VT-2', name: 'Ống thép' },
        unit: { name: 'Cây' },
        quantity: 4,
        unitPrice: 2500,
      }),
    ]);

    const context = await renderedContext();

    expect(context.order_items).toEqual([
      expect.objectContaining({
        stt: 1,
        item_code: 'VT-1',
        item_name: 'Thép tấm',
        unit_name: 'Kg',
        quantity: formatDecimal(10),
        unit_price: formatDecimal(1000),
        line_total: formatDecimal(10000),
        converted_quantity: '-',
      }),
      expect.objectContaining({
        stt: 2,
        item_code: 'VT-2',
        line_total: formatDecimal(10000),
      }),
    ]);
  });

  it('prices a line with a quotation quantity by it and shows the quotation unit', async () => {
    setReads([
      orderLine({
        quantity: 100,
        unitPrice: 50,
        quotationUnit: 'Thùng',
        quotationQuantity: 4,
      }),
    ]);

    const context = await renderedContext();

    expect(context.order_items).toEqual([
      expect.objectContaining({
        converted_quantity: `${formatDecimal(4)} Thùng`,
        line_total: formatDecimal(200),
      }),
    ]);
  });

  it('prints blank price and total for a line with no unit price', async () => {
    setReads([orderLine({ unitPrice: null })]);

    const context = await renderedContext();

    expect(context.order_items).toEqual([
      expect.objectContaining({ unit_price: '', line_total: '' }),
    ]);
  });

  it('prints the totals with the same formula as the detail screen', async () => {
    const context = await renderedContext();

    expect(context).toMatchObject({
      subtotal: formatDecimal(10000),
      vat_rates: `${formatDecimal(10)}%: ${formatDecimal(1000)}`,
      vat_amount: formatDecimal(1000),
      other_cost: formatDecimal(500),
      grand_total: formatDecimal(11500),
      advance_payment: formatDecimal(2000),
      balance_due: formatDecimal(9500),
    });
  });

  it('lists each source purchase request once, sorted', async () => {
    setReads([
      orderLine({ purchaseRequestCode: 'DXMH-9' }),
      orderLine({ purchaseRequestCode: 'DXMH-2' }),
      orderLine({ purchaseRequestCode: 'DXMH-9' }),
    ]);

    const context = await renderedContext();

    expect(context.source_purchase_request_codes).toBe('DXMH-2, DXMH-9');
  });
});
