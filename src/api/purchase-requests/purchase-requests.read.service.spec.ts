import { HttpStatus, StreamableFile } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { formatDecimal } from '../../common/utils/decimal.js';
import { DEFAULT_PAGE_LIMIT, OrderBy } from '../../constants/app.constant.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, QueryMockArgs } from '../../test-utils/chainable-mock.js';
import { FormTemplateType } from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import type { GetPurchaseRequestsReq } from './schemas/get-purchase-requests.req.schema.js';
import { PurchaseRequestsService } from './purchase-requests.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

const purchaseRequestId = 'purchase-request-id';

// Dòng đủ field: schema response bắt buộc đủ, thiếu field là lỗi 500.
const storedPurchaseRequest = (overrides: Record<string, unknown> = {}) => ({
  id: purchaseRequestId,
  code: 'PR-00001',
  status: 'APPROVED',
  note: null,
  neededDate: new Date('2026-12-20T00:00:00Z'),
  createdAt: new Date('2026-12-01T18:00:00Z'),
  archivedAt: null,
  sentAt: null,
  approvedAt: new Date('2026-12-02T03:00:00Z'),
  rejectedAt: null,
  rejectionReason: null,
  department: {
    id: 'department-id',
    code: 'KT',
    name: 'Phòng Kỹ thuật',
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  },
  requesterBy: { id: 'requester-id', code: 'NV-01', fullName: 'Người đề xuất' },
  senderBy: null,
  approverBy: { id: 'approver-id', code: 'NV-02', fullName: 'Người duyệt' },
  rejecterBy: null,
  productionOrder: null,
  productionJob: null,
  ...overrides,
});

const pageOptions = (
  query: Partial<GetPurchaseRequestsReq> = {},
): GetPurchaseRequestsReq => ({
  limit: DEFAULT_PAGE_LIMIT,
  page: 1,
  order: OrderBy.ASC,
  ...query,
});

describe('PurchaseRequestsService reading', () => {
  let service: PurchaseRequestsService;
  let mockDb: {
    select: Mock;
    query: {
      purchaseRequests: { findMany: Mock; findFirst: Mock };
      inventoryReceipts: { findMany: Mock };
    };
  };
  let renderPdf: Mock;

  const errorOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      const exception = error as AppException;
      return {
        status: exception.getStatus(),
        errorCode: (exception.getResponse() as { errorCode?: string })
          .errorCode,
      };
    }
    throw new Error('expected the call to throw');
  };

  beforeEach(async () => {
    renderPdf = vi.fn().mockResolvedValue(Buffer.from('pdf'));
    mockDb = {
      select: vi.fn().mockReturnValue(chainable([{ total: 0 }])),
      query: {
        purchaseRequests: { findMany: vi.fn(), findFirst: vi.fn() },
        inventoryReceipts: { findMany: vi.fn() },
      },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseRequestsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PdfRendererService, useValue: { render: renderPdf } },
      ],
    }).compile();
    service = moduleRef.get(PurchaseRequestsService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('getPurchaseRequests', () => {
    it('pages with limit and offset and reports the total from the count query', async () => {
      mockDb.query.purchaseRequests.findMany.mockResolvedValue([
        storedPurchaseRequest(),
      ]);
      mockDb.select.mockReturnValue(chainable([{ total: 45 }]));

      const page = await service.getPurchaseRequests(
        pageOptions({ limit: 20, page: 3 }),
      );

      const [queryArgs] = mockDb.query.purchaseRequests.findMany.mock
        .calls[0] as [QueryMockArgs];
      expect(queryArgs.limit).toBe(20);
      expect(queryArgs.offset).toBe(40);
      expect(page.data).toHaveLength(1);
      expect(page.pagination).toMatchObject({
        limit: 20,
        currentPage: 3,
        totalRecords: 45,
        totalPages: 3,
        previousPage: 2,
      });
    });

    it('lifts the buyer PO number of the production order onto the row', async () => {
      mockDb.query.purchaseRequests.findMany.mockResolvedValue([
        storedPurchaseRequest({
          productionOrder: {
            id: 'lsx-id',
            code: 'LSX-001',
            order: { buyerPoNo: 'PO-KH-77' },
          },
        }),
        storedPurchaseRequest({ id: 'other-id', productionOrder: null }),
      ]);

      const page = await service.getPurchaseRequests(pageOptions());

      expect(page.data[0].productionOrder).toMatchObject({
        code: 'LSX-001',
        buyerPoNo: 'PO-KH-77',
      });
      expect(page.data[1].productionOrder).toBeNull();
    });

    it('keeps only the fields of the list DTO', async () => {
      mockDb.query.purchaseRequests.findMany.mockResolvedValue([
        storedPurchaseRequest({ createdBy: 'internal-column' }),
      ]);

      const page = await service.getPurchaseRequests(pageOptions());

      expect(page.data[0]).not.toHaveProperty('createdBy');
      expect(page.data[0]).toHaveProperty('code', 'PR-00001');
    });
  });

  describe('getPurchaseRequest', () => {
    it('rejects an unknown request with 404 E112 without loading lines', async () => {
      mockDb.query.purchaseRequests.findFirst.mockResolvedValue(undefined);

      const error = await errorOf(service.getPurchaseRequest('missing-id'));

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E112,
      });
      expect(mockDb.query.inventoryReceipts.findMany).not.toHaveBeenCalled();
    });
  });

  describe('exportPurchaseRequestPdf', () => {
    const exportWith = async (
      purchaseRequest: unknown,
      lines: unknown[] = [],
    ) => {
      mockDb.query.purchaseRequests.findFirst.mockResolvedValue(
        purchaseRequest,
      );
      mockDb.select.mockReturnValue(chainable(lines));
      const file = await service.exportPurchaseRequestPdf(purchaseRequestId);
      const [templateType, context] = renderPdf.mock.calls[0] as [
        FormTemplateType,
        Record<string, unknown>,
      ];
      return { file, templateType, context };
    };

    it('rejects an unknown request with 404 E112 and renders nothing', async () => {
      mockDb.query.purchaseRequests.findFirst.mockResolvedValue(undefined);
      mockDb.select.mockReturnValue(chainable([]));

      const error = await errorOf(
        service.exportPurchaseRequestPdf(purchaseRequestId),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E112,
      });
      expect(renderPdf).not.toHaveBeenCalled();
    });

    it('renders the BM 09-03 template into an attachment named after the code', async () => {
      const { file, templateType } = await exportWith(storedPurchaseRequest());

      expect(templateType).toBe(FormTemplateType.PURCHASE_REQUEST);
      expect(file).toBeInstanceOf(StreamableFile);
      expect(file.getHeaders()).toEqual({
        type: 'application/pdf',
        disposition: 'attachment; filename="de-xuat-mua-hang_PR-00001.pdf"',
        length: 3,
      });
    });

    it('prints the dates in Vietnam time and the signers of the document', async () => {
      const { context } = await exportWith(storedPurchaseRequest());

      expect(context).toMatchObject({
        code: 'PR-00001',
        // 18:00 UTC ngày 01/12 là 01:00 ngày 02/12 giờ Việt Nam.
        request_date: '02/12/2026',
        creator_date: '02/12/2026',
        needed_date: '20/12/2026',
        approver_date: '02/12/2026',
        department_name: 'Phòng Kỹ thuật',
        creator_name: 'Người đề xuất',
        approver_name: 'Người duyệt',
      });
    });

    it('leaves the approver blank while the request is not approved', async () => {
      const { context } = await exportWith(
        storedPurchaseRequest({ approverBy: null, approvedAt: null }),
      );

      expect(context).toMatchObject({ approver_name: '', approver_date: '' });
    });

    it('numbers the lines and formats the quantities', async () => {
      const { context } = await exportWith(storedPurchaseRequest(), [
        {
          item: { code: 'VT-1', name: 'Thép tấm' },
          unit: { name: 'Kg' },
          quantity: 1200.5,
          note: 'Gấp',
        },
        {
          item: { code: 'VT-2', name: 'Bu lông' },
          unit: { name: 'Cái' },
          quantity: 8,
          note: null,
        },
      ]);

      expect(context.request_items).toEqual([
        {
          stt: 1,
          item_code: 'VT-1',
          item_name: 'Thép tấm',
          unit_name: 'Kg',
          quantity: formatDecimal(1200.5),
          note: 'Gấp',
        },
        {
          stt: 2,
          item_code: 'VT-2',
          item_name: 'Bu lông',
          unit_name: 'Cái',
          quantity: '8',
          note: '',
        },
      ]);
    });

    it.each([
      {
        label: 'the buyer PO alone',
        buyerPoNo: 'PO-KH-77',
        note: null,
        expected: 'PO-KH-77',
      },
      {
        label: 'the PO followed by the reason when both exist',
        buyerPoNo: 'PO-KH-77',
        note: 'Bù hao hụt',
        expected: 'PO-KH-77 (Bù hao hụt)',
      },
      {
        label: 'the reason alone for a hand-made request',
        buyerPoNo: null,
        note: 'Bổ sung vật tư bảo trì',
        expected: 'Bổ sung vật tư bảo trì',
      },
      { label: 'nothing', buyerPoNo: null, note: null, expected: '' },
    ])('prints $label as the source', async ({ buyerPoNo, note, expected }) => {
      const productionOrder = buyerPoNo
        ? { id: 'lsx-id', order: { buyerPoNo } }
        : null;

      const { context } = await exportWith(
        storedPurchaseRequest({ note, productionOrder }),
      );

      expect(context.source).toBe(expected);
    });
  });
});
