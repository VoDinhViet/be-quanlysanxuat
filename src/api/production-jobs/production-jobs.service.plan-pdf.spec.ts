import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { ProductionOrderNcrAction } from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainableMock } from '../../test-utils/chainable-mock.js';
import { FormTemplateType } from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { PurchaseRequestsService } from '../purchase-requests/purchase-requests.service.js';
import { UsersService } from '../users/users.service.js';
import { ProductionJobsService } from './production-jobs.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));
vi.mock('../purchase-requests/purchase-requests.service.js', () => ({
  PurchaseRequestsService: class {},
}));
vi.mock('../users/users.service.js', () => ({ UsersService: class {} }));
vi.mock('../oqc/oqc.query.js', () => ({ getOqcRequestableQuantity: vi.fn() }));
vi.mock('../inventory/available-quantity.query.js', () => ({
  availableQuantityByItemSubquery: vi.fn(),
  getAvailableQuantities: vi.fn(),
}));
vi.mock('./production-job-snapshot.query.js', () => ({
  createJobSnapshot: vi.fn(),
  clearJobSnapshot: vi.fn(),
}));

type PlanLine = {
  stt: number;
  item_code: string;
  revision: string | null;
  item_name: string;
  quantity: string;
  technical_requirements: string;
  po_code: string;
  ncr_label: string;
  completion_deadline: string;
  note: string;
};

const planRow = (overrides: Record<string, unknown> = {}) => ({
  quantity: 10,
  itemRevision: 'B',
  ncrAction: null,
  item: { code: 'FG-1', name: 'Bàn ăn' },
  order: { code: 'SO001', dueDate: new Date('2026-12-20T00:00:00Z') },
  customer: { name: 'Công ty A' },
  ...overrides,
});

describe('ProductionJobsService exportProductionPlanPdf', () => {
  let service: ProductionJobsService;
  let mockDb: { select: Mock };
  let pdfRendererService: { render: Mock };

  const renderedContext = () =>
    (pdfRendererService.render.mock.calls[0] as unknown[])[1] as {
      customer_name: string;
      report_code: string;
      report_date: string;
      total_quantity: string;
      jobs: PlanLine[];
    };

  beforeEach(async () => {
    vi.clearAllMocks();
    pdfRendererService = {
      render: vi.fn().mockResolvedValue(Buffer.from('%PDF')),
    };
    mockDb = { select: chainableMock([planRow()]) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionJobsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PurchaseRequestsService, useValue: {} },
        { provide: UsersService, useValue: {} },
        { provide: PdfRendererService, useValue: pdfRendererService },
      ],
    }).compile();
    service = moduleRef.get(ProductionJobsService);
  });

  it('rejects when none of the selected jobs exists with E082 404 and renders nothing', async () => {
    mockDb.select = chainableMock([]);

    const error = await service
      .exportProductionPlanPdf({ jobIds: ['job-1'] })
      .catch((caught: unknown) => caught as AppException);

    expect(error).toBeInstanceOf(AppException);
    expect((error as AppException).getStatus()).toBe(HttpStatus.NOT_FOUND);
    expect(
      ((error as AppException).getResponse() as { errorCode: string })
        .errorCode,
    ).toBe(ErrorCode.E082);
    expect(pdfRendererService.render).not.toHaveBeenCalled();
  });

  it('renders the production plan template and returns a PDF attachment', async () => {
    const file = await service.exportProductionPlanPdf({ jobIds: ['job-1'] });

    expect(pdfRendererService.render).toHaveBeenCalledWith(
      FormTemplateType.PRODUCTION_PLAN,
      expect.any(Object),
    );
    const headers = file.getHeaders();
    expect(headers.type).toBe('application/pdf');
    expect(headers.disposition).toMatch(/^attachment; filename="[^"]+\.pdf"$/);
  });

  it('numbers one line per job with its revision, quantity, order code and deadline', async () => {
    mockDb.select = chainableMock([
      planRow(),
      planRow({
        quantity: 2.5,
        itemRevision: null,
        item: { code: 'FG-2', name: 'Ghế' },
        order: { code: 'SO002', dueDate: null },
      }),
    ]);

    await service.exportProductionPlanPdf({ jobIds: ['job-1', 'job-2'] });

    expect(renderedContext().jobs).toEqual([
      {
        stt: 1,
        item_code: 'FG-1',
        revision: 'B',
        item_name: 'Bàn ăn',
        quantity: '10',
        technical_requirements: '',
        po_code: 'SO001',
        ncr_label: '',
        completion_deadline: '20/12/2026',
        note: '',
      },
      {
        stt: 2,
        item_code: 'FG-2',
        revision: null,
        item_name: 'Ghế',
        quantity: '2,5',
        technical_requirements: '',
        po_code: 'SO002',
        ncr_label: '',
        completion_deadline: '',
        note: '',
      },
    ]);
  });

  it('totals the quantities of all jobs', async () => {
    mockDb.select = chainableMock([
      planRow({ quantity: 10 }),
      planRow({ quantity: 2.5 }),
    ]);

    await service.exportProductionPlanPdf({ jobIds: ['job-1', 'job-2'] });

    expect(renderedContext().total_quantity).toBe('12,5');
  });

  it('lists each customer once and skips jobs without a customer', async () => {
    mockDb.select = chainableMock([
      planRow({ customer: { name: 'Công ty A' } }),
      planRow({ customer: null }),
      planRow({ customer: { name: 'Công ty B' } }),
      planRow({ customer: { name: 'Công ty A' } }),
    ]);

    await service.exportProductionPlanPdf({ jobIds: ['job-1'] });

    expect(renderedContext().customer_name).toBe('Công ty A, Công ty B');
  });

  it.each([
    [ProductionOrderNcrAction.REWORK, 'sửa chữa'],
    [ProductionOrderNcrAction.REMAKE, 'làm mới'],
  ])(
    'labels a %s secondary production order as "%s"',
    async (action, label) => {
      mockDb.select = chainableMock([planRow({ ncrAction: action })]);

      await service.exportProductionPlanPdf({ jobIds: ['job-1'] });

      expect(renderedContext().jobs[0].ncr_label).toBe(label);
    },
  );

  it('stamps the report with a KH- code and the Vietnam date', async () => {
    vi.useFakeTimers({
      now: new Date('2026-12-31T18:30:00Z'),
      toFake: ['Date'],
    });

    try {
      await service.exportProductionPlanPdf({ jobIds: ['job-1'] });
    } finally {
      vi.useRealTimers();
    }

    expect(renderedContext().report_code).toBe('KH-20270101-0130');
    expect(renderedContext().report_date).toBe('01/01/2027');
  });
});
