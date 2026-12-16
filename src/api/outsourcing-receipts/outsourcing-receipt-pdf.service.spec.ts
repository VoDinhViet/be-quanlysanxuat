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
import { OutsourcingReceiptPdfService } from './outsourcing-receipt-pdf.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

const receiptId = 'outsourcing-receipt-id';

const storedReceipt = (overrides: Record<string, unknown> = {}) => ({
  id: receiptId,
  code: 'OS-IN-0001',
  receiptDate: new Date('2026-12-05T00:00:00Z'),
  note: 'Giao đủ' as string | null,
  // 20:00 UTC đã sang ngày kế tiếp theo giờ Việt Nam.
  createdAt: new Date('2026-12-04T20:00:00Z'),
  postedAt: new Date('2026-12-05T03:00:00Z') as Date | null,
  supplier: {
    name: 'Công ty Mạ A',
    address: '12 Lê Lợi, Quận 1',
    taxCode: '0312345678' as string | null,
  },
  creatorBy: { fullName: 'Người lập' } as { fullName: string } | null,
  posterBy: { fullName: 'Thủ kho' } as { fullName: string } | null,
  ...overrides,
});

const receiptLine = (overrides: Record<string, unknown> = {}) => ({
  orderCode: 'OS-OUT-0001',
  jobCode: '26-LSX00001-001' as string | null,
  itemCode: 'CT-1',
  itemName: 'Chi tiết 1',
  unitName: 'Cái' as string | null,
  quantity: 1234.5,
  weight: 20 as number | null,
  note: 'Đạt' as string | null,
  ...overrides,
});

describe('OutsourcingReceiptPdfService', () => {
  let service: OutsourcingReceiptPdfService;
  let findReceipt: Mock;
  let selectMock: Mock;
  let renderPdf: Mock;

  // Hai `select` song song: dòng phiếu, rồi IQC đầu tiên.
  const setReads = (lines: unknown[], inspections: unknown[] = []) => {
    selectMock
      .mockReset()
      .mockReturnValueOnce(chainable(lines))
      .mockReturnValueOnce(chainable(inspections));
  };
  const renderedContext = async () => {
    await service.exportOutsourcingReceiptPdf(receiptId);
    const [, context] = renderPdf.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    return context;
  };

  beforeEach(async () => {
    findReceipt = vi.fn().mockResolvedValue(storedReceipt());
    selectMock = vi.fn();
    setReads([receiptLine()]);
    renderPdf = vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4'));
    const mockDb = {
      query: { outsourcingReceipts: { findFirst: findReceipt } },
      select: selectMock,
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutsourcingReceiptPdfService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PdfRendererService, useValue: { render: renderPdf } },
      ],
    }).compile();
    service = moduleRef.get(OutsourcingReceiptPdfService);
  });

  it('rejects an unknown receipt with 404 E170 and renders nothing', async () => {
    findReceipt.mockResolvedValue(undefined);

    await expect(
      service.exportOutsourcingReceiptPdf(receiptId),
    ).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      response: { errorCode: ErrorCode.E170 },
    });
    setReads([receiptLine()]);
    await expect(
      service.exportOutsourcingReceiptPdf(receiptId),
    ).rejects.toBeInstanceOf(AppException);
    expect(renderPdf).not.toHaveBeenCalled();
  });

  it('renders the receive slip template and answers a PDF attachment named after the code', async () => {
    const file = await service.exportOutsourcingReceiptPdf(receiptId);

    expect(renderPdf).toHaveBeenCalledWith(
      FormTemplateType.OUTSOURCING_RECEIVE_SLIP,
      expect.any(Object),
    );
    const headers = file.getHeaders();
    expect(headers.type).toBe('application/pdf');
    expect(headers.disposition).toMatch(
      /^attachment; filename=".*OS-IN-0001\.pdf"$/,
    );
  });

  it('prints the header, the supplier, the creator and the poster with dates in Vietnam time', async () => {
    const context = await renderedContext();

    expect(context).toMatchObject({
      code: 'OS-IN-0001',
      receipt_date: '05/12/2026',
      supplier_name: 'Công ty Mạ A',
      supplier_address: '12 Lê Lợi, Quận 1',
      supplier_tax_code: '0312345678',
      note: 'Giao đủ',
      creator_name: 'Người lập',
      creator_date: '05/12/2026',
      poster_name: 'Thủ kho',
      poster_date: '05/12/2026',
    });
  });

  it('prints the lines numbered from 1 with the converted quantity in kg', async () => {
    const context = await renderedContext();

    expect(context.receipt_items).toEqual([
      {
        stt: 1,
        job_code: '26-LSX00001-001',
        item_code: 'CT-1',
        item_name: 'Chi tiết 1',
        unit_name: 'Cái',
        quantity: formatDecimal(1234.5),
        converted_quantity: `${formatDecimal(20)} kg`,
        note: 'Đạt',
      },
    ]);
  });

  it('prints a dash for a line with no weight and blanks for what is missing', async () => {
    setReads([
      receiptLine({ weight: null, jobCode: null, unitName: null, note: null }),
    ]);

    const context = await renderedContext();

    expect((context.receipt_items as unknown[])[0]).toMatchObject({
      job_code: '',
      unit_name: '',
      converted_quantity: '-',
      note: '',
    });
  });

  it('joins the distinct OS-OUT codes of the lines, one per code', async () => {
    setReads([
      receiptLine({ orderCode: 'OS-OUT-0001' }),
      receiptLine({ orderCode: 'OS-OUT-0002' }),
      receiptLine({ orderCode: 'OS-OUT-0001' }),
    ]);

    const context = await renderedContext();

    expect(context.order_codes).toBe('OS-OUT-0001, OS-OUT-0002');
  });

  it('prints the inspector and start date of the first IQC in the QC box', async () => {
    setReads(
      [receiptLine()],
      [
        {
          inspectorName: 'Nhân viên QC',
          startedAt: new Date('2026-12-05T20:00:00Z'),
        },
      ],
    );

    const context = await renderedContext();

    expect(context).toMatchObject({
      qc_name: 'Nhân viên QC',
      qc_date: '06/12/2026',
    });
  });

  it('leaves the QC box blank when no IQC exists, and tax code, note, creator and poster blank when missing', async () => {
    findReceipt.mockResolvedValue(
      storedReceipt({
        note: null,
        postedAt: null,
        creatorBy: null,
        posterBy: null,
        supplier: { name: 'Công ty Mạ A', address: 'Q1', taxCode: null },
      }),
    );

    const context = await renderedContext();

    expect(context).toMatchObject({
      qc_name: '',
      qc_date: '',
      supplier_tax_code: '',
      note: '',
      creator_name: '',
      poster_name: '',
      poster_date: '',
    });
  });

  it('leaves the QC date blank when the IQC has not started', async () => {
    setReads(
      [receiptLine()],
      [{ inspectorName: 'Nhân viên QC', startedAt: null }],
    );

    const context = await renderedContext();

    expect(context).toMatchObject({ qc_name: 'Nhân viên QC', qc_date: '' });
  });
});
