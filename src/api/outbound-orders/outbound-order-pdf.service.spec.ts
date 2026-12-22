import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FormTemplateType } from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { formatDecimal } from '../../common/utils/decimal.js';
import { OutboundOrderPdfService } from './outbound-order-pdf.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

const outboundOrderId = 'outbound-order-id';

const storedOutboundOrder = (overrides: Record<string, unknown> = {}) => ({
  id: outboundOrderId,
  code: 'DO-261130-001',
  fulfillmentDate: new Date('2026-12-10T00:00:00Z'),
  deliveryAddress: 'Kho khách, Bình Dương',
  receiverName: 'Anh Nam',
  receiverPhone: '0900000002',
  note: 'Giao giờ hành chính',
  createdAt: new Date('2026-12-01T20:00:00Z'),
  approvedAt: new Date('2026-12-02T01:00:00Z'),
  partner: {
    name: 'Khách A',
    taxCode: '0312345678',
    phoneNumber: '0281234567',
    email: 'a@example.com',
  },
  creatorBy: { fullName: 'Người lập' },
  approverBy: { fullName: 'Người duyệt' },
  ...overrides,
});

const deliveryLine = (overrides: Record<string, unknown> = {}) => ({
  buyerPoNo: 'PO-001',
  consigneeAddress: 'Địa chỉ trên đơn',
  itemName: 'Bánh răng',
  unitName: 'Cái',
  quantity: 1200.5,
  ngQuantity: 2,
  note: 'Hàng dễ vỡ',
  ...overrides,
});

describe('OutboundOrderPdfService', () => {
  let service: OutboundOrderPdfService;
  let findOutboundOrder: Mock;
  let renderPdf: Mock;
  let selectLines: Mock;
  const setDeliveryLines = (lines: unknown[]) => {
    selectLines.mockReturnValue(chainable(lines));
  };

  const renderedContext = async () => {
    await service.exportOutboundOrderPdf(outboundOrderId);
    const [, context] = renderPdf.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    return context;
  };

  beforeEach(async () => {
    selectLines = vi.fn();
    setDeliveryLines([deliveryLine()]);
    findOutboundOrder = vi.fn().mockResolvedValue(storedOutboundOrder());
    renderPdf = vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4'));
    const mockDb = {
      query: { outboundOrders: { findFirst: findOutboundOrder } },
      select: selectLines,
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutboundOrderPdfService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PdfRendererService, useValue: { render: renderPdf } },
      ],
    }).compile();
    service = moduleRef.get(OutboundOrderPdfService);
  });

  it('rejects an unknown document with 404 E195 and renders nothing', async () => {
    findOutboundOrder.mockResolvedValue(undefined);

    await expect(
      service.exportOutboundOrderPdf(outboundOrderId),
    ).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      response: { errorCode: ErrorCode.E195 },
    });
    expect(renderPdf).not.toHaveBeenCalled();
  });

  it('throws an AppException so the filter can answer with the error code', async () => {
    findOutboundOrder.mockResolvedValue(undefined);

    await expect(
      service.exportOutboundOrderPdf(outboundOrderId),
    ).rejects.toBeInstanceOf(AppException);
  });

  it('renders the delivery note template and answers a PDF attachment named after the code', async () => {
    const file = await service.exportOutboundOrderPdf(outboundOrderId);

    expect(renderPdf).toHaveBeenCalledWith(
      FormTemplateType.DELIVERY_NOTE,
      expect.any(Object),
    );
    const headers = file.getHeaders();
    expect(headers.type).toBe('application/pdf');
    expect(headers.disposition).toMatch(
      /^attachment; filename=".*DO-261130-001\.pdf"$/,
    );
  });

  it('prints the header, the partner and the receiver', async () => {
    const context = await renderedContext();

    expect(context).toMatchObject({
      code: 'DO-261130-001',
      fulfillment_date: '10/12/2026',
      partner_name: 'Khách A',
      partner_tax_code: '0312345678',
      partner_phone: '0281234567',
      partner_email: 'a@example.com',
      receiver_name: 'Anh Nam',
      delivery_address: 'Kho khách, Bình Dương',
      note: 'Giao giờ hành chính',
    });
  });

  it('falls back to the receiver phone when the partner has none, and to blanks for missing fields', async () => {
    findOutboundOrder.mockResolvedValue(
      storedOutboundOrder({
        partner: {
          name: 'Khách B',
          taxCode: null,
          phoneNumber: null,
          email: null,
        },
        receiverName: null,
        note: null,
      }),
    );

    const context = await renderedContext();

    expect(context).toMatchObject({
      partner_phone: '0900000002',
      partner_tax_code: '',
      partner_email: '',
      receiver_name: '',
      note: '',
    });
  });

  it('prints an empty phone when neither the partner nor the receiver has one', async () => {
    findOutboundOrder.mockResolvedValue(
      storedOutboundOrder({
        partner: { name: 'Khách B', phoneNumber: null },
        receiverPhone: null,
      }),
    );

    expect((await renderedContext()).partner_phone).toBe('');
  });

  it.each([
    ['no address on the document', null],
    ['an empty address on the document', ''],
  ])(
    'takes the consignee address of the first line for %s (pickup)',
    async (_label, deliveryAddress) => {
      findOutboundOrder.mockResolvedValue(
        storedOutboundOrder({ deliveryAddress }),
      );
      setDeliveryLines([
        deliveryLine({ consigneeAddress: 'Địa chỉ dòng một' }),
        deliveryLine({ consigneeAddress: 'Địa chỉ dòng hai' }),
      ]);

      expect((await renderedContext()).delivery_address).toBe(
        'Địa chỉ dòng một',
      );
    },
  );

  it('prints an empty address when the document and the first line have none', async () => {
    findOutboundOrder.mockResolvedValue(
      storedOutboundOrder({ deliveryAddress: null }),
    );
    setDeliveryLines([deliveryLine({ consigneeAddress: null })]);

    expect((await renderedContext()).delivery_address).toBe('');
  });

  it('prints an empty address when the document has no line and no address', async () => {
    findOutboundOrder.mockResolvedValue(
      storedOutboundOrder({ deliveryAddress: null }),
    );
    setDeliveryLines([]);

    const context = await renderedContext();

    expect(context.delivery_address).toBe('');
    expect(context.delivery_items).toEqual([]);
  });

  it('numbers the lines and prints the buyer PO, empty for an order without one', async () => {
    setDeliveryLines([
      deliveryLine({ buyerPoNo: 'PO-001', note: null }),
      deliveryLine({ buyerPoNo: null, itemName: 'Trục', quantity: 3 }),
    ]);

    const context = await renderedContext();

    expect(context.delivery_items).toEqual([
      {
        stt: 1,
        buyer_po_no: 'PO-001',
        item_name: 'Bánh răng',
        unit_name: 'Cái',
        quantity: formatDecimal(1200.5),
        ng_quantity: '2',
        note: '',
      },
      {
        stt: 2,
        buyer_po_no: '',
        item_name: 'Trục',
        unit_name: 'Cái',
        quantity: '3',
        ng_quantity: '2',
        note: 'Hàng dễ vỡ',
      },
    ]);
  });

  it('dates the creator and approver signatures by the Vietnam day', async () => {
    const context = await renderedContext();

    // 20:00 UTC ngày 01/12 đã là ngày 02/12 ở Việt Nam.
    expect(context).toMatchObject({
      creator_name: 'Người lập',
      creator_date: '02/12/2026',
      approver_name: 'Người duyệt',
      approver_date: '02/12/2026',
    });
  });

  it('leaves the approver signature blank while the document is not approved', async () => {
    findOutboundOrder.mockResolvedValue(
      storedOutboundOrder({ approvedAt: null, approverBy: null }),
    );

    const context = await renderedContext();

    expect(context).toMatchObject({ approver_name: '', approver_date: '' });
  });

  it('leaves the creator name blank when the creator account is gone', async () => {
    findOutboundOrder.mockResolvedValue(
      storedOutboundOrder({ creatorBy: null }),
    );

    expect((await renderedContext()).creator_name).toBe('');
  });
});
