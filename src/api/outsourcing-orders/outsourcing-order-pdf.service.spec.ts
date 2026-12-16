import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { formatDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { AppException } from '../../exceptions/app.exception.js';
import { FormTemplateType } from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { OutsourcingOrderPdfService } from './outsourcing-order-pdf.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

const orderId = 'outsourcing-order-id';

const storedOrder = (overrides: Record<string, unknown> = {}) => ({
  id: orderId,
  code: 'OS-OUT-0001',
  sendDate: new Date('2026-12-01T00:00:00Z'),
  expectedReturnDate: new Date('2026-12-10T00:00:00Z') as Date | null,
  note: 'Gấp' as string | null,
  // 20:00 UTC đã sang ngày kế tiếp theo giờ Việt Nam.
  createdAt: new Date('2026-11-27T20:00:00Z'),
  approvedAt: new Date('2026-11-28T03:00:00Z') as Date | null,
  supplier: {
    name: 'Công ty Mạ A',
    address: '12 Lê Lợi, Quận 1',
    taxCode: '0312345678' as string | null,
  },
  creatorBy: { fullName: 'Người lập' } as { fullName: string } | null,
  approverBy: { fullName: 'Người duyệt' } as { fullName: string } | null,
  ...overrides,
});

const orderLine = (overrides: Record<string, unknown> = {}) => ({
  jobCode: '26-LSX00001-001' as string | null,
  itemCode: 'CT-1',
  itemName: 'Chi tiết 1',
  unitName: 'Cái' as string | null,
  quantity: 1234.5,
  weight: 20 as number | null,
  note: 'Mạ 2 lớp' as string | null,
  ...overrides,
});

describe('OutsourcingOrderPdfService', () => {
  let service: OutsourcingOrderPdfService;
  let findOrder: Mock;
  let selectMock: Mock;
  let renderPdf: Mock;

  const renderedContext = async () => {
    await service.exportOutsourcingOrderPdf(orderId);
    const [, context] = renderPdf.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    return context;
  };

  beforeEach(async () => {
    findOrder = vi.fn().mockResolvedValue(storedOrder());
    selectMock = vi.fn((): unknown => chainable([orderLine()]));
    renderPdf = vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4'));
    const mockDb = {
      query: { outsourcingOrders: { findFirst: findOrder } },
      select: selectMock,
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutsourcingOrderPdfService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PdfRendererService, useValue: { render: renderPdf } },
      ],
    }).compile();
    service = moduleRef.get(OutsourcingOrderPdfService);
  });

  it('rejects an unknown order with 404 E165 and renders nothing', async () => {
    findOrder.mockResolvedValue(undefined);

    await expect(
      service.exportOutsourcingOrderPdf(orderId),
    ).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      response: { errorCode: ErrorCode.E165 },
    });
    await expect(
      service.exportOutsourcingOrderPdf(orderId),
    ).rejects.toBeInstanceOf(AppException);
    expect(renderPdf).not.toHaveBeenCalled();
  });

  it('renders the send slip template and answers a PDF attachment named after the code', async () => {
    const file = await service.exportOutsourcingOrderPdf(orderId);

    expect(renderPdf).toHaveBeenCalledWith(
      FormTemplateType.OUTSOURCING_SEND_SLIP,
      expect.any(Object),
    );
    const headers = file.getHeaders();
    expect(headers.type).toBe('application/pdf');
    expect(headers.disposition).toMatch(
      /^attachment; filename=".*OS-OUT-0001\.pdf"$/,
    );
  });

  it('prints the header, the supplier and the dates in Vietnam time', async () => {
    const context = await renderedContext();

    expect(context).toMatchObject({
      code: 'OS-OUT-0001',
      send_date: '01/12/2026',
      expected_return_date: '10/12/2026',
      supplier_name: 'Công ty Mạ A',
      supplier_address: '12 Lê Lợi, Quận 1',
      supplier_tax_code: '0312345678',
      note: 'Gấp',
      creator_name: 'Người lập',
      creator_date: '28/11/2026',
      approver_name: 'Người duyệt',
      approver_date: '28/11/2026',
    });
  });

  it('prints the lines numbered from 1 with the converted quantity in kg', async () => {
    const context = await renderedContext();

    expect(context.order_items).toEqual([
      {
        stt: 1,
        job_code: '26-LSX00001-001',
        item_code: 'CT-1',
        item_name: 'Chi tiết 1',
        unit_name: 'Cái',
        quantity: formatDecimal(1234.5),
        converted_quantity: `${formatDecimal(20)} kg`,
        note: 'Mạ 2 lớp',
      },
    ]);
  });

  it('prints a dash for a line with no weight and blanks for what is missing', async () => {
    selectMock.mockReturnValue(
      chainable([
        orderLine({ weight: null, jobCode: null, unitName: null, note: null }),
        orderLine({ itemCode: 'CT-2' }),
      ]),
    );

    const context = await renderedContext();

    const [first, second] = context.order_items as Record<string, unknown>[];
    expect(first).toMatchObject({
      stt: 1,
      job_code: '',
      unit_name: '',
      converted_quantity: '-',
      note: '',
    });
    expect(second).toMatchObject({ stt: 2, item_code: 'CT-2' });
  });

  it('leaves the return date, tax code, note and approval blank on an order not yet approved', async () => {
    findOrder.mockResolvedValue(
      storedOrder({
        expectedReturnDate: null,
        note: null,
        approvedAt: null,
        approverBy: null,
        creatorBy: null,
        supplier: { name: 'Công ty Mạ A', address: 'Q1', taxCode: null },
      }),
    );

    const context = await renderedContext();

    expect(context).toMatchObject({
      expected_return_date: '',
      supplier_tax_code: '',
      note: '',
      creator_name: '',
      approver_name: '',
      approver_date: '',
    });
  });
});
