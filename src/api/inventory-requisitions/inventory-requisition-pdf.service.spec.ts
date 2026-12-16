import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { formatDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { InventoryRequisitionType } from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { FormTemplateType } from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { InventoryRequisitionPdfService } from './inventory-requisition-pdf.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

const requisitionId = 'requisition-id';

const storedRequisition = (overrides: Record<string, unknown> = {}) => ({
  id: requisitionId,
  code: 'MR-2026-0001',
  type: InventoryRequisitionType.PRODUCTION,
  // 22:30 UTC ngày 05/12 đã là 06/12 theo giờ Việt Nam.
  requisitionDate: new Date('2026-12-05T22:30:00Z'),
  reason: 'Sửa máy',
  note: 'Lãnh trong ca sáng',
  department: { name: 'Xưởng cơ khí' },
  productionOrder: { order: { buyerPoNo: 'PO-KH-77' } },
  productionJob: { code: 'JOB-0042' },
  creatorBy: { fullName: 'Người lập' },
  createdAt: new Date('2026-12-05T20:00:00Z'),
  approverBy: { fullName: 'Người duyệt' },
  approvedAt: new Date('2026-12-06T03:00:00Z'),
  ...overrides,
});

const requisitionLine = (overrides: Record<string, unknown> = {}) => ({
  item: { code: 'VT-1', name: 'Thép tấm' },
  unit: { name: 'Kg' },
  quantity: 1234.5,
  note: 'Cắt ngắn' as string | null,
  ...overrides,
});

describe('InventoryRequisitionPdfService', () => {
  let service: InventoryRequisitionPdfService;
  let findRequisition: Mock;
  let selectMock: Mock;
  let renderPdf: Mock;

  const renderedContext = async () => {
    await service.exportInventoryRequisitionPdf(requisitionId);
    const [, context] = renderPdf.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    return context;
  };

  beforeEach(async () => {
    findRequisition = vi.fn().mockResolvedValue(storedRequisition());
    selectMock = chainableMock([requisitionLine()]);
    renderPdf = vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4'));

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryRequisitionPdfService,
        {
          provide: getDrizzleToken(),
          useValue: {
            query: { inventoryRequisitions: { findFirst: findRequisition } },
            select: selectMock,
          },
        },
        { provide: PdfRendererService, useValue: { render: renderPdf } },
      ],
    }).compile();
    service = moduleRef.get(InventoryRequisitionPdfService);
  });

  it('rejects an unknown requisition with 404 E223 and renders nothing', async () => {
    findRequisition.mockResolvedValue(undefined);

    await expect(
      service.exportInventoryRequisitionPdf(requisitionId),
    ).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      response: { errorCode: ErrorCode.E223 },
    });
    expect(renderPdf).not.toHaveBeenCalled();
  });

  it('throws an AppException so the filter can answer with the error code', async () => {
    findRequisition.mockResolvedValue(undefined);

    await expect(
      service.exportInventoryRequisitionPdf(requisitionId),
    ).rejects.toBeInstanceOf(AppException);
  });

  it('renders the material requisition template and answers a PDF attachment named after the code', async () => {
    const file = await service.exportInventoryRequisitionPdf(requisitionId);

    expect(renderPdf).toHaveBeenCalledWith(
      FormTemplateType.MATERIAL_REQUISITION,
      expect.any(Object),
    );
    const headers = file.getHeaders();
    expect(headers.type).toBe('application/pdf');
    expect(headers.disposition).toMatch(
      /^attachment; filename=".*MR-2026-0001\.pdf"$/,
    );
  });

  it('prints the header, department, job and note with dates in Vietnam time', async () => {
    const context = await renderedContext();

    expect(context).toMatchObject({
      code: 'MR-2026-0001',
      requisition_date: '06/12/2026',
      job_code: 'JOB-0042',
      department_name: 'Xưởng cơ khí',
      note: 'Lãnh trong ca sáng',
      creator_name: 'Người lập',
      creator_date: '06/12/2026',
      approver_name: 'Người duyệt',
      approver_date: '06/12/2026',
    });
  });

  it('prints the PO number of the order as the source of a PRODUCTION requisition', async () => {
    const context = await renderedContext();

    expect(context.source).toBe('PO-KH-77');
  });

  it('prints the reason as the source of an OTHER requisition, ignoring any order', async () => {
    findRequisition.mockResolvedValue(
      storedRequisition({ type: InventoryRequisitionType.OTHER }),
    );

    const context = await renderedContext();

    expect(context.source).toBe('Sửa máy');
  });

  it('prints a blank source when a PRODUCTION requisition has no order', async () => {
    findRequisition.mockResolvedValue(
      storedRequisition({ productionOrder: null }),
    );

    const context = await renderedContext();

    expect(context.source).toBe('');
  });

  it('prints a blank source when an OTHER requisition has no reason', async () => {
    findRequisition.mockResolvedValue(
      storedRequisition({
        type: InventoryRequisitionType.OTHER,
        reason: null,
      }),
    );

    const context = await renderedContext();

    expect(context.source).toBe('');
  });

  it('prints blanks for what the requisition does not have, including an unapproved date', async () => {
    findRequisition.mockResolvedValue(
      storedRequisition({
        productionJob: null,
        department: null,
        note: null,
        creatorBy: null,
        approverBy: null,
        approvedAt: null,
      }),
    );

    const context = await renderedContext();

    expect(context).toMatchObject({
      job_code: '',
      department_name: '',
      note: '',
      creator_name: '',
      approver_name: '',
      approver_date: '',
    });
  });

  it('numbers the lines from 1 and formats the quantity, blanking a missing note', async () => {
    selectMock.mockReturnValue(
      chainable([
        requisitionLine(),
        requisitionLine({
          item: { code: 'VT-2', name: 'Bu lông' },
          unit: { name: 'Cái' },
          quantity: 20,
          note: null,
        }),
      ]),
    );

    const context = await renderedContext();

    expect(context.requisition_items).toEqual([
      {
        stt: 1,
        item_code: 'VT-1',
        item_name: 'Thép tấm',
        unit_name: 'Kg',
        quantity: formatDecimal(1234.5),
        note: 'Cắt ngắn',
      },
      {
        stt: 2,
        item_code: 'VT-2',
        item_name: 'Bu lông',
        unit_name: 'Cái',
        quantity: formatDecimal(20),
        note: '',
      },
    ]);
  });

  it('prints an empty table for a requisition without lines', async () => {
    selectMock.mockReturnValue(chainable([]));

    const context = await renderedContext();

    expect(context.requisition_items).toEqual([]);
  });
});
