import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { formatDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { AppException } from '../../exceptions/app.exception.js';
import { FormTemplateType } from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { SupplierReturnPdfService } from './supplier-return-pdf.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

const supplierReturnId = 'supplier-return-id';

const storedReturn = (overrides: Record<string, unknown> = {}) => ({
  id: supplierReturnId,
  code: 'PTNCC-2026-0001',
  quantity: 1234.5,
  note: null as string | null,
  postNote: 'Đã giao xe NCC',
  itemCode: null as string | null,
  itemName: null as string | null,
  returnDate: new Date('2026-11-24T20:00:00Z'),
  createdAt: new Date('2026-11-20T03:00:00Z'),
  postedAt: new Date('2026-11-25T03:00:00Z') as Date | null,
  item: { code: 'VT-1', name: 'Thép tấm', unit: { name: 'Kg' } } as {
    code: string;
    name: string;
    unit: { name: string };
  } | null,
  supplier: {
    name: 'Công ty Thép A',
    address: '12 Lê Lợi, Quận 1',
    taxCode: '0312345678' as string | null,
  },
  qualityInspection: {
    inspectionNo: 'IQC-2026-0007',
    approvedAt: new Date('2026-11-21T20:00:00Z'),
    approverBy: { fullName: 'Người duyệt' },
  } as {
    inspectionNo: string;
    approvedAt: Date | null;
    approverBy: { fullName: string } | null;
  } | null,
  qualityInspectionResult: { dispositionNote: 'Lỗi kích thước' } as {
    dispositionNote: string | null;
  } | null,
  creatorBy: { fullName: 'Người lập' } as { fullName: string } | null,
  posterBy: { fullName: 'Thủ kho' } as { fullName: string } | null,
  outsourcingReceiptItem: null as {
    outsourcingOrderItem: { unitId: string };
  } | null,
  ...overrides,
});

describe('SupplierReturnPdfService', () => {
  let service: SupplierReturnPdfService;
  let findSupplierReturn: Mock;
  let findUnit: Mock;
  let renderPdf: Mock;

  const renderedContext = async () => {
    await service.exportSupplierReturnPdf(supplierReturnId);
    const [, context] = renderPdf.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    return context;
  };

  beforeEach(async () => {
    findSupplierReturn = vi.fn().mockResolvedValue(storedReturn());
    findUnit = vi.fn().mockResolvedValue(undefined);
    renderPdf = vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4'));
    const mockDb = {
      query: {
        supplierReturns: { findFirst: findSupplierReturn },
        units: { findFirst: findUnit },
      },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        SupplierReturnPdfService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PdfRendererService, useValue: { render: renderPdf } },
      ],
    }).compile();
    service = moduleRef.get(SupplierReturnPdfService);
  });

  it('rejects an unknown supplier return with 404 E137 and renders nothing', async () => {
    findSupplierReturn.mockResolvedValue(undefined);

    await expect(
      service.exportSupplierReturnPdf(supplierReturnId),
    ).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      response: { errorCode: ErrorCode.E137 },
    });
    await expect(
      service.exportSupplierReturnPdf(supplierReturnId),
    ).rejects.toBeInstanceOf(AppException);
    expect(renderPdf).not.toHaveBeenCalled();
  });

  it('renders the supplier return template and answers a PDF attachment named after the code', async () => {
    const file = await service.exportSupplierReturnPdf(supplierReturnId);

    expect(renderPdf).toHaveBeenCalledWith(
      FormTemplateType.SUPPLIER_RETURN_SLIP,
      expect.any(Object),
    );
    const headers = file.getHeaders();
    expect(headers.type).toBe('application/pdf');
    expect(headers.disposition).toMatch(
      /^attachment; filename=".*PTNCC-2026-0001\.pdf"$/,
    );
  });

  it('prints the supplier, the IQC code and the dates in Vietnam time', async () => {
    const context = await renderedContext();

    expect(context).toMatchObject({
      code: 'PTNCC-2026-0001',
      supplier_name: 'Công ty Thép A',
      supplier_address: '12 Lê Lợi, Quận 1',
      supplier_tax_code: '0312345678',
      iqc_code: 'IQC-2026-0007',
      // 20:00 UTC đã sang ngày kế tiếp theo giờ Việt Nam.
      return_date: '25/11/2026',
      qc_date: '20/11/2026',
      note: 'Đã giao xe NCC',
    });
  });

  it('prints exactly one line with the live item, the unit and the formatted quantity', async () => {
    const context = await renderedContext();

    expect(context.return_items).toEqual([
      {
        stt: 1,
        item_code: 'VT-1',
        item_name: 'Thép tấm',
        unit_name: 'Kg',
        quantity: formatDecimal(1234.5),
        converted_quantity: '-',
        note: '',
      },
    ]);
  });

  it('prints the signers, and leaves the poster date empty while the return is not posted', async () => {
    const posted = await renderedContext();
    expect(posted).toMatchObject({
      qc_name: 'Người lập',
      poster_name: 'Thủ kho',
      poster_date: '25/11/2026',
      approver_name: 'Người duyệt',
      approver_date: '22/11/2026',
    });

    renderPdf.mockClear();
    findSupplierReturn.mockResolvedValue(
      storedReturn({ postedAt: null, posterBy: null, postNote: null }),
    );
    const draft = await renderedContext();
    expect(draft).toMatchObject({
      poster_name: '',
      poster_date: '',
      note: '',
    });
  });

  describe('return reason', () => {
    it('prefers the return note over the IQC disposition note', async () => {
      findSupplierReturn.mockResolvedValue(storedReturn({ note: 'Sai màu' }));

      expect(await renderedContext()).toMatchObject({
        return_reason: 'Sai màu',
      });
    });

    it('falls back to the IQC disposition note, then to an empty string', async () => {
      expect(await renderedContext()).toMatchObject({
        return_reason: 'Lỗi kích thước',
      });

      renderPdf.mockClear();
      findSupplierReturn.mockResolvedValue(
        storedReturn({ qualityInspectionResult: null }),
      );
      expect(await renderedContext()).toMatchObject({ return_reason: '' });
    });
  });

  describe('approval box', () => {
    it('is empty when the IQC is not approved yet', async () => {
      findSupplierReturn.mockResolvedValue(
        storedReturn({
          qualityInspection: {
            inspectionNo: 'IQC-2026-0007',
            approvedAt: null,
            approverBy: null,
          },
        }),
      );

      expect(await renderedContext()).toMatchObject({
        iqc_code: 'IQC-2026-0007',
        approver_name: '',
        approver_date: '',
      });
    });

    it('is empty when the return has no inspection at all', async () => {
      findSupplierReturn.mockResolvedValue(
        storedReturn({ qualityInspection: null }),
      );

      expect(await renderedContext()).toMatchObject({
        iqc_code: '',
        approver_name: '',
        approver_date: '',
      });
    });
  });

  describe('item without a live item row', () => {
    const componentReturn = (overrides: Record<string, unknown> = {}) =>
      storedReturn({
        item: null,
        itemCode: 'BTP-9',
        itemName: 'Bán thành phẩm',
        outsourcingReceiptItem: { outsourcingOrderItem: { unitId: 'unit-1' } },
        ...overrides,
      });

    it('prints the snapshot code and name and the unit of the source outsourcing line', async () => {
      findSupplierReturn.mockResolvedValue(componentReturn());
      findUnit.mockResolvedValue({ name: 'Cái' });

      const context = await renderedContext();

      expect(findUnit).toHaveBeenCalledTimes(1);
      expect(context.return_items).toEqual([
        expect.objectContaining({
          item_code: 'BTP-9',
          item_name: 'Bán thành phẩm',
          unit_name: 'Cái',
        }),
      ]);
    });

    it('prints an empty unit when the source outsourcing line is gone', async () => {
      findSupplierReturn.mockResolvedValue(
        componentReturn({ outsourcingReceiptItem: null }),
      );

      const context = await renderedContext();

      expect(findUnit).not.toHaveBeenCalled();
      expect(context.return_items).toEqual([
        expect.objectContaining({ unit_name: '' }),
      ]);
    });

    it('does not look up a unit when the live item exists', async () => {
      findSupplierReturn.mockResolvedValue(
        storedReturn({
          outsourcingReceiptItem: {
            outsourcingOrderItem: { unitId: 'unit-1' },
          },
        }),
      );

      await renderedContext();

      expect(findUnit).not.toHaveBeenCalled();
    });

    it('prints empty code and name when neither item nor snapshot exists', async () => {
      findSupplierReturn.mockResolvedValue(storedReturn({ item: null }));

      const context = await renderedContext();

      expect(context.return_items).toEqual([
        expect.objectContaining({ item_code: '', item_name: '' }),
      ]);
    });
  });

  it('prints an empty tax code for a supplier without one', async () => {
    findSupplierReturn.mockResolvedValue(
      storedReturn({
        supplier: { name: 'NCC B', address: 'Hà Nội', taxCode: null },
      }),
    );

    expect(await renderedContext()).toMatchObject({ supplier_tax_code: '' });
  });
});
