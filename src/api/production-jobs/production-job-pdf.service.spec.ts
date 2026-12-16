import { HttpStatus, Logger } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { vi, type Mock } from 'vitest';

import { formatDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { FormTemplateType } from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { ProductionJobPdfService } from './production-job-pdf.service.js';

const chain = (result: unknown): object => chainable(result) as object;

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

// Chỉ phần dựng ngữ cảnh PDF. Các join của truy vấn Job, thứ tự công đoạn/vật tư và việc chọn log
// `CREATED` của đúng Job nằm trong SQL nên cần DB; bản vẽ HTML thật do `PdfRendererService`.

const jobId = 'job-1';

const storedJob = (overrides: Record<string, unknown> = {}) => ({
  code: '26-LSX00001-001',
  quantity: 1234.5,
  itemRevision: 'B' as string | null,
  productionOrderNote: 'Ghi chú của LSX' as string | null,
  buyerPoNo: 'PO-KH-77' as string | null,
  // 22:30 UTC ngày 05/12 đã là 06/12 theo giờ Việt Nam.
  orderDate: new Date('2026-12-05T22:30:00Z'),
  dueDate: new Date('2026-12-20T03:00:00Z') as Date | null,
  customerName: 'Công ty Khách' as string | null,
  itemCode: 'TP-1',
  itemName: 'Thành phẩm 1',
  unitName: 'Bộ' as string | null,
  imageStorageKey: null as string | null,
  imageMimetype: null as string | null,
  ...overrides,
});

const jobMaterial = (overrides: Record<string, unknown> = {}) => ({
  code: 'VT-1',
  name: 'Thép tấm',
  unitName: 'Kg',
  requiredQty: 1234.5,
  ...overrides,
});

type StoredData = {
  job?: unknown;
  notes?: unknown[];
  operations?: unknown[];
  bomItems?: unknown[];
  materials?: unknown[];
  creationLog?: unknown;
};

describe('ProductionJobPdfService', () => {
  let service: ProductionJobPdfService;
  let selectMock: Mock;
  let findCreationLog: Mock;
  let renderPdf: Mock;
  let uploadDir: string;
  let tempRoot: string;

  // Thứ tự select trùng thứ tự service gọi: Job, ghi chú, công đoạn, node BOM, vật tư.
  const store = ({
    job = storedJob(),
    notes = [],
    operations = [],
    bomItems = [],
    materials = [],
    creationLog = undefined,
  }: StoredData = {}) => {
    const queue = [
      [job].filter(Boolean),
      notes,
      operations,
      bomItems,
      materials,
    ];
    selectMock.mockImplementation(() => chain(queue.shift()));
    findCreationLog.mockResolvedValue(creationLog);
  };

  const renderedContext = async () => {
    await service.exportProductionJobPdf(jobId);
    const [, context] = renderPdf.mock.calls[0] as [
      unknown,
      Record<string, unknown>,
    ];
    return context;
  };

  beforeAll(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'production-job-pdf-'));
    uploadDir = join(tempRoot, 'uploads');
    await mkdir(uploadDir);
  });

  afterAll(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    selectMock = vi.fn();
    findCreationLog = vi.fn();
    renderPdf = vi.fn().mockResolvedValue(Buffer.from('%PDF-1.4'));

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionJobPdfService,
        {
          provide: getDrizzleToken(),
          useValue: {
            select: selectMock,
            query: { productionJobLogs: { findFirst: findCreationLog } },
          },
        },
        { provide: PdfRendererService, useValue: { render: renderPdf } },
        {
          provide: ConfigService,
          useValue: { getOrThrow: vi.fn(() => uploadDir) },
        },
      ],
    }).compile();
    service = moduleRef.get(ProductionJobPdfService);
    store();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects an unknown job with 404 E082 and renders nothing', async () => {
    store({ job: null });

    await expect(service.exportProductionJobPdf(jobId)).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
      response: { errorCode: ErrorCode.E082 },
    });
    expect(selectMock).toHaveBeenCalledTimes(1);
    expect(renderPdf).not.toHaveBeenCalled();
  });

  it('renders the production job order template and answers a PDF attachment named after the job code', async () => {
    const file = await service.exportProductionJobPdf(jobId);

    expect(renderPdf).toHaveBeenCalledWith(
      FormTemplateType.PRODUCTION_JOB_ORDER,
      expect.any(Object),
    );
    const headers = file.getHeaders();
    expect(headers.type).toBe('application/pdf');
    expect(headers.disposition).toMatch(
      /^attachment; filename=".*26-LSX00001-001\.pdf"$/,
    );
  });

  describe('header', () => {
    it('prints the job, order, customer and product with dates in Vietnam time', async () => {
      const context = await renderedContext();

      expect(context).toMatchObject({
        job_code: '26-LSX00001-001',
        order_po_code: 'PO-KH-77',
        order_date: '06/12/2026',
        due_date: '20/12/2026',
        customer_name: 'Công ty Khách',
        item_code: 'TP-1',
        item_name: 'Thành phẩm 1',
        revision: 'B',
        quantity: formatDecimal(1234.5),
        unit_name: 'Bộ',
      });
    });

    it('draws a Code128 barcode of the job code', async () => {
      const context = await renderedContext();

      expect(context.barcode_svg).toEqual(expect.stringContaining('<svg'));
    });

    it('prints blanks for what the order and item do not have', async () => {
      store({
        job: storedJob({
          buyerPoNo: null,
          dueDate: null,
          customerName: null,
          itemRevision: null,
          unitName: null,
        }),
      });

      const context = await renderedContext();

      expect(context).toMatchObject({
        order_po_code: '',
        due_date: '',
        customer_name: '',
        revision: '',
        unit_name: '',
      });
    });
  });

  describe('note', () => {
    it('joins the notes of the job with line breaks, ignoring the production order note', async () => {
      store({ notes: [{ content: 'Dòng 1' }, { content: 'Dòng 2' }] });

      const context = await renderedContext();

      expect(context.note).toBe('Dòng 1\nDòng 2');
    });

    it('falls back to the production order note when the job has no note', async () => {
      const context = await renderedContext();

      expect(context.note).toBe('Ghi chú của LSX');
    });

    it('prints a blank note when neither the job nor the production order has one', async () => {
      store({ job: storedJob({ productionOrderNote: null }) });

      const context = await renderedContext();

      expect(context.note).toBe('');
    });
  });

  describe('signature', () => {
    it('prints the creator and date from the CREATED log in Vietnam time', async () => {
      store({
        creationLog: {
          createdAt: new Date('2026-12-05T22:30:00Z'),
          performerBy: { fullName: 'Người tạo Job' },
        },
      });

      const context = await renderedContext();

      expect(context).toMatchObject({
        approver_name: 'Người tạo Job',
        approver_date: '06/12/2026',
      });
    });

    it('prints blanks when the job has no CREATED log', async () => {
      const context = await renderedContext();

      expect(context).toMatchObject({ approver_name: '', approver_date: '' });
    });

    it('prints the date but a blank name when the log has no performer', async () => {
      store({
        creationLog: {
          createdAt: new Date('2026-12-05T22:30:00Z'),
          performerBy: null,
        },
      });

      const context = await renderedContext();

      expect(context).toMatchObject({
        approver_name: '',
        approver_date: '06/12/2026',
      });
    });
  });

  describe('materials', () => {
    it('numbers the lines from 1 and formats the quantity', async () => {
      store({
        materials: [
          jobMaterial(),
          jobMaterial({
            code: 'VT-2',
            name: 'Bu lông',
            unitName: 'Cái',
            requiredQty: 20,
          }),
        ],
      });

      const context = await renderedContext();

      expect(context.materials).toEqual([
        {
          stt: 1,
          item_code: 'VT-1',
          item_name: 'Thép tấm',
          unit_name: 'Kg',
          quantity: formatDecimal(1234.5),
        },
        {
          stt: 2,
          item_code: 'VT-2',
          item_name: 'Bu lông',
          unit_name: 'Cái',
          quantity: formatDecimal(20),
        },
      ]);
    });

    it('prints an empty table for a job without material needs', async () => {
      const context = await renderedContext();

      expect(context.materials).toEqual([]);
    });
  });

  describe('product image', () => {
    const imageBytes = Buffer.from('fake-png-bytes');

    it('inlines the image of the item from the upload directory as a data URI', async () => {
      await writeFile(join(uploadDir, 'item-fg.png'), imageBytes);
      store({
        job: storedJob({
          imageStorageKey: 'item-fg.png',
          imageMimetype: 'image/png',
        }),
      });

      const context = await renderedContext();

      expect(context.image_data_uri).toBe(
        `data:image/png;base64,${imageBytes.toString('base64')}`,
      );
    });

    it('leaves the frame blank when the item has no image', async () => {
      const context = await renderedContext();

      expect(context.image_data_uri).toBe('');
    });

    it('leaves the frame blank without a warning when the file is missing from disk', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn');
      store({
        job: storedJob({
          imageStorageKey: 'missing.png',
          imageMimetype: 'image/png',
        }),
      });

      const context = await renderedContext();

      expect(context.image_data_uri).toBe('');
      expect(warn).not.toHaveBeenCalled();
      expect(renderPdf).toHaveBeenCalled();
    });

    it('leaves the frame blank and still renders when the path cannot be read for another reason, logging a warning', async () => {
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      await mkdir(join(uploadDir, 'a-directory'), { recursive: true });
      store({
        job: storedJob({
          imageStorageKey: 'a-directory',
          imageMimetype: 'image/png',
        }),
      });

      const context = await renderedContext();

      expect(context.image_data_uri).toBe('');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(renderPdf).toHaveBeenCalled();
    });

    it('refuses a storage key that climbs out of the upload directory', async () => {
      await writeFile(join(tempRoot, 'secret.png'), imageBytes);
      store({
        job: storedJob({
          imageStorageKey: '../secret.png',
          imageMimetype: 'image/png',
        }),
      });

      const context = await renderedContext();

      expect(context.image_data_uri).toBe('');
    });
  });
});
