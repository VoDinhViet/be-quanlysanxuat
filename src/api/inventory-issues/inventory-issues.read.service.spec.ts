import { HttpStatus, StreamableFile } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { EmptyFilter } from 'drizzle-orm/relations';
import { vi, type Mock } from 'vitest';

import { buildXlsxBuffer, EXPORT_ROW_LIMIT } from '../../common/utils/excel.js';
import { formatDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  FileKind,
  InventoryDocumentStatus,
  InventoryIssueType,
  inventoryIssues,
  InventoryRequisitionType,
  UploadType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { FormTemplateType } from '../../templates/form-templates.registry.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import {
  chainableMock,
  QueryMockArgs,
} from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { INVENTORY_ISSUE_EXPORT_COLUMNS } from './inventory-issues.export.js';
import { InventoryIssuesService } from './inventory-issues.service.js';
import { OrderBy } from '../../constants/app.constant.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));
vi.mock('../../common/utils/excel.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/excel.js')),
  buildXlsxBuffer: vi.fn(),
}));

const issueId = 'issue-id';

// Dòng đủ field: schema response bắt buộc đủ, thiếu field là lỗi 500.
const storedIssue = (overrides: Record<string, unknown> = {}) => ({
  id: issueId,
  code: 'PXK-2026-0001',
  issueType: InventoryIssueType.PRODUCTION,
  status: InventoryDocumentStatus.DRAFT,
  issueDate: new Date('2026-12-01T03:00:00Z'),
  note: 'Ghi chú phiếu',
  postNote: null,
  productionOrder: null,
  productionJob: null,
  outboundOrder: null,
  department: null,
  requesterBy: null,
  posterBy: null,
  creatorBy: null,
  postedAt: null,
  items: [],
  files: [],
  createdAt: new Date('2026-12-01T03:00:00Z'),
  updatedAt: new Date('2026-12-01T03:00:00Z'),
  ...overrides,
});

// Lệnh sản xuất kèm đơn bán, đủ field cho ref của schema response.
const productionOrderWithBuyerPo = {
  id: 'production-order-id',
  code: 'LSX-1',
  order: { buyerPoNo: 'PO-77' },
};

// File bằng chứng thô, đủ field trước khi schema suy ra `url`.
const storedFile = (id: string) => ({
  id,
  storageKey: `files/${id}.pdf`,
  thumbnailStorageKey: null,
  originalName: `${id}.pdf`,
  mimetype: 'application/pdf',
  size: 1024,
  type: UploadType.INVENTORY_ISSUE_EVIDENCE,
  kind: FileKind.DOCUMENT,
  createdAt: new Date('2026-12-01T03:00:00Z'),
});

const generatingRequisition = (overrides: Record<string, unknown> = {}) => ({
  id: 'requisition-id',
  code: 'MR-2026-0001',
  type: InventoryRequisitionType.PRODUCTION,
  reason: 'Lãnh bổ sung',
  issueId,
  ...overrides,
});

describe('InventoryIssuesService read and export', () => {
  let service: InventoryIssuesService;
  let renderPdf: Mock;
  let mockDb: {
    query: Record<string, Record<string, Mock>>;
    select: Mock;
  };

  // Các `db.select` theo thứ tự service gọi (đếm tổng hoặc danh sách trước, phiếu lãnh sau).
  const queueSelects = (...selectResults: unknown[]) => {
    for (const selectResult of selectResults) {
      mockDb.select.mockReturnValueOnce(chainableMock(selectResult)());
    }
  };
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
      query: {
        inventoryIssues: {
          findMany: vi.fn().mockResolvedValue([]),
          findFirst: vi.fn().mockResolvedValue(storedIssue()),
        },
        inventoryRequisitions: { findFirst: vi.fn() },
      },
      select: vi.fn(),
    };
    (buildXlsxBuffer as Mock).mockReset();
    (buildXlsxBuffer as Mock).mockResolvedValue(Buffer.from('xlsx'));

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryIssuesService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: InventoryPostingService, useValue: {} },
        { provide: FilesService, useValue: {} },
        { provide: PdfRendererService, useValue: { render: renderPdf } },
      ],
    }).compile();
    service = moduleRef.get(InventoryIssuesService);
  });

  describe('getInventoryIssues', () => {
    const pageOptions = { limit: 10, page: 2, order: OrderBy.ASC };

    it('pages the issues, newest first, with the total from the count query', async () => {
      mockDb.query.inventoryIssues.findMany.mockResolvedValue([storedIssue()]);
      queueSelects([{ total: 25 }], []);

      const page = await service.getInventoryIssues(pageOptions);

      expect(page.data).toHaveLength(1);
      expect(page.pagination).toMatchObject({
        limit: 10,
        currentPage: 2,
        totalRecords: 25,
        totalPages: 3,
      });
      const findArgs = (
        mockDb.query.inventoryIssues.findMany.mock.calls[0] as [QueryMockArgs]
      )[0];
      expect(findArgs).toMatchObject({ limit: 10, offset: 10 });
      expect(findArgs.orderBy).toEqual({
        issueDate: 'desc',
        createdAt: 'desc',
      });
    });

    it('builds no filter when the query has none, and one when it has', async () => {
      queueSelects([{ total: 0 }]);
      await service.getInventoryIssues(pageOptions);
      queueSelects([{ total: 0 }]);
      await service.getInventoryIssues({
        ...pageOptions,
        status: InventoryDocumentStatus.DRAFT,
      });

      const [unfiltered, filtered] = (
        mockDb.query.inventoryIssues.findMany.mock.calls as [QueryMockArgs][]
      ).map((call) =>
        (
          call[0].where as {
            RAW: (table: typeof inventoryIssues) => unknown;
          }
        ).RAW(inventoryIssues),
      );
      expect(unfiltered).toBe(EmptyFilter);
      expect(filtered).not.toBe(EmptyFilter);
    });

    it('skips the requisition lookup when the page is empty', async () => {
      queueSelects([{ total: 0 }]);

      const page = await service.getInventoryIssues(pageOptions);

      expect(page.data).toEqual([]);
      expect(mockDb.select).toHaveBeenCalledTimes(1);
    });

    it('shows the buyer PO of the sales order for a requisition made from a production order', async () => {
      mockDb.query.inventoryIssues.findMany.mockResolvedValue([
        storedIssue({ productionOrder: productionOrderWithBuyerPo }),
      ]);
      queueSelects([{ total: 1 }], [generatingRequisition()]);

      const page = await service.getInventoryIssues(pageOptions);

      expect(page.data[0]).toMatchObject({
        poOrReason: 'PO-77',
        requisition: { code: 'MR-2026-0001' },
      });
    });

    it('shows the requisition reason for any other requisition', async () => {
      mockDb.query.inventoryIssues.findMany.mockResolvedValue([
        storedIssue({ productionOrder: productionOrderWithBuyerPo }),
      ]);
      queueSelects(
        [{ total: 1 }],
        [generatingRequisition({ type: InventoryRequisitionType.OTHER })],
      );

      const page = await service.getInventoryIssues(pageOptions);

      expect(page.data[0].poOrReason).toBe('Lãnh bổ sung');
    });

    it('falls back to the issue note and a null requisition for a hand-made issue', async () => {
      mockDb.query.inventoryIssues.findMany.mockResolvedValue([storedIssue()]);
      queueSelects([{ total: 1 }], []);

      const page = await service.getInventoryIssues(pageOptions);

      expect(page.data[0]).toMatchObject({
        poOrReason: 'Ghi chú phiếu',
        requisition: null,
      });
    });

    it('matches each requisition to its own issue', async () => {
      mockDb.query.inventoryIssues.findMany.mockResolvedValue([
        storedIssue({ id: 'issue-a' }),
        storedIssue({ id: 'issue-b' }),
      ]);
      queueSelects(
        [{ total: 2 }],
        [generatingRequisition({ issueId: 'issue-b', code: 'MR-B' })],
      );

      const page = await service.getInventoryIssues(pageOptions);

      expect(page.data.map((issue) => issue.requisition?.code ?? null)).toEqual(
        [null, 'MR-B'],
      );
    });
  });

  describe('getInventoryIssue', () => {
    it('rejects an unknown issue with E096 before looking up the requisition', async () => {
      mockDb.query.inventoryIssues.findFirst.mockResolvedValue(undefined);

      const failure = await errorOf(service.getInventoryIssue(issueId));

      expect(failure).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E096,
      });
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('returns the evidence files flattened and the generating requisition', async () => {
      mockDb.query.inventoryIssues.findFirst.mockResolvedValue(
        storedIssue({
          postNote: 'Đã giao',
          files: [
            { file: storedFile('file-1') },
            { file: storedFile('file-2') },
          ],
        }),
      );
      queueSelects([generatingRequisition()]);

      const issue = await service.getInventoryIssue(issueId);

      expect(issue.files.map((file) => file.id)).toEqual(['file-1', 'file-2']);
      expect(issue.postNote).toBe('Đã giao');
      expect(issue.requisition).toMatchObject({ code: 'MR-2026-0001' });
    });

    it('returns a null requisition and no files for a hand-made issue', async () => {
      mockDb.query.inventoryIssues.findFirst.mockResolvedValue(
        storedIssue({ files: [] }),
      );
      queueSelects([]);

      const issue = await service.getInventoryIssue(issueId);

      expect(issue.requisition).toBeNull();
      expect(issue.files).toEqual([]);
    });
  });

  describe('exportInventoryIssues', () => {
    const listedIssue = (overrides: Record<string, unknown> = {}) => ({
      id: issueId,
      code: 'PXK-2026-0001',
      note: 'Ghi chú phiếu',
      outboundOrderCode: null,
      partnerName: null,
      issueDate: new Date('2026-12-01T03:00:00Z'),
      issueType: InventoryIssueType.PRODUCTION,
      departmentName: 'Xưởng 1',
      productionJobCode: 'JOB-1',
      productionOrderCode: 'LSX-1',
      buyerPoNo: 'PO-9',
      status: InventoryDocumentStatus.DRAFT,
      creatorName: 'Người lập',
      ...overrides,
    });

    it('rejects more than the row limit with E336 and builds no file', async () => {
      queueSelects(
        Array.from({ length: EXPORT_ROW_LIMIT + 1 }, () => listedIssue()),
      );

      const failure = await errorOf(service.exportInventoryIssues({}));

      expect(failure).toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E336,
      });
      expect(buildXlsxBuffer).not.toHaveBeenCalled();
    });

    it('exports exactly the row limit', async () => {
      queueSelects(
        Array.from({ length: EXPORT_ROW_LIMIT }, () => listedIssue()),
        [],
      );

      await service.exportInventoryIssues({});

      expect(buildXlsxBuffer).toHaveBeenCalledTimes(1);
    });

    it('adds the requisition code and the PO or reason to each exported row', async () => {
      queueSelects(
        [listedIssue(), listedIssue({ id: 'issue-b', code: 'PXK-2026-0002' })],
        [generatingRequisition({ type: InventoryRequisitionType.OTHER })],
      );

      await service.exportInventoryIssues({});

      const [sheetName, columns, exportedIssues] = (buildXlsxBuffer as Mock)
        .mock.calls[0] as [string, unknown, Record<string, unknown>[]];
      expect(sheetName).toBe('Phiếu xuất kho');
      expect(columns).toBe(INVENTORY_ISSUE_EXPORT_COLUMNS);
      expect(exportedIssues).toEqual([
        expect.objectContaining({
          code: 'PXK-2026-0001',
          requisitionCode: 'MR-2026-0001',
          poOrReason: 'Lãnh bổ sung',
        }),
        expect.objectContaining({
          code: 'PXK-2026-0002',
          requisitionCode: null,
          poOrReason: 'Ghi chú phiếu',
        }),
      ]);
    });

    it('uses the buyer PO for a requisition made from a production order', async () => {
      queueSelects([listedIssue()], [generatingRequisition()]);

      await service.exportInventoryIssues({});

      const [, , exportedIssues] = (buildXlsxBuffer as Mock).mock.calls[0] as [
        unknown,
        unknown,
        Record<string, unknown>[],
      ];
      expect(exportedIssues[0].poOrReason).toBe('PO-9');
    });

    it('returns an xlsx attachment named by the Vietnam timestamp', async () => {
      queueSelects([]);

      const file = await service.exportInventoryIssues({});

      expect(file).toBeInstanceOf(StreamableFile);
      expect(file.getHeaders()).toMatchObject({
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        disposition: expect.stringMatching(
          /^attachment; filename="inventory-issues-\d{8}-\d{4}\.xlsx"$/,
        ) as string,
      });
    });
  });

  describe('exportInventoryIssuePdf', () => {
    const pdfIssue = (overrides: Record<string, unknown> = {}) =>
      storedIssue({
        createdAt: new Date('2026-12-01T20:00:00Z'),
        postedAt: null,
        department: { name: 'Xưởng 1' },
        requesterBy: { fullName: 'Người lãnh' },
        creatorBy: { fullName: 'Người lập' },
        posterBy: null,
        productionJob: { code: 'JOB-1' },
        productionOrder: { order: { buyerPoNo: 'PO-77' } },
        items: [
          {
            item: { code: 'VT-1', name: 'Thép tấm' },
            unit: { name: 'Kg' },
            quantity: 1234.5,
            note: null,
          },
          {
            item: { code: 'VT-2', name: 'Bu lông' },
            unit: { name: 'Cái' },
            quantity: 10,
            note: 'Loại M8',
          },
        ],
        ...overrides,
      });
    const approvedRequisition = () => ({
      code: 'MR-2026-0001',
      type: InventoryRequisitionType.PRODUCTION,
      reason: null,
      approvedAt: new Date('2026-12-01T20:00:00Z'),
      approverBy: { fullName: 'Người duyệt' },
    });

    beforeEach(() => {
      mockDb.query.inventoryIssues.findFirst.mockResolvedValue(pdfIssue());
    });

    it('rejects an unknown issue with E096 and renders nothing', async () => {
      mockDb.query.inventoryIssues.findFirst.mockResolvedValue(undefined);

      const failure = await errorOf(service.exportInventoryIssuePdf(issueId));

      expect(failure).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E096,
      });
      expect(renderPdf).not.toHaveBeenCalled();
    });

    it('renders the BM 09-02 form with the requisition approver and the issue poster', async () => {
      mockDb.query.inventoryIssues.findFirst.mockResolvedValue(
        pdfIssue({
          postedAt: new Date('2026-12-02T03:00:00Z'),
          posterBy: { fullName: 'Thủ kho' },
        }),
      );
      mockDb.query.inventoryRequisitions.findFirst.mockResolvedValue(
        approvedRequisition(),
      );

      await service.exportInventoryIssuePdf(issueId);

      expect(renderPdf).toHaveBeenCalledWith(FormTemplateType.STOCK_OUT_SLIP, {
        code: 'PXK-2026-0001',
        requisition_code: 'MR-2026-0001',
        issue_date: '01/12/2026',
        department_name: 'Xưởng 1',
        requester_name: 'Người lãnh',
        creator_name: 'Người lập',
        // 20h UTC ngày 01/12 đã sang ngày 02/12 giờ Việt Nam.
        creator_date: '02/12/2026',
        approver_name: 'Người duyệt',
        approver_date: '02/12/2026',
        poster_name: 'Thủ kho',
        poster_date: '02/12/2026',
        source: 'PO-77',
        job_code: 'JOB-1',
        issue_items: [
          {
            stt: 1,
            item_code: 'VT-1',
            item_name: 'Thép tấm',
            unit_name: 'Kg',
            quantity: formatDecimal(1234.5),
            note: '',
          },
          {
            stt: 2,
            item_code: 'VT-2',
            item_name: 'Bu lông',
            unit_name: 'Cái',
            quantity: formatDecimal(10),
            note: 'Loại M8',
          },
        ],
      });
    });

    it('leaves the signature blocks and links empty for a hand-made draft', async () => {
      mockDb.query.inventoryIssues.findFirst.mockResolvedValue(
        pdfIssue({
          department: null,
          requesterBy: null,
          creatorBy: null,
          productionJob: null,
          productionOrder: null,
        }),
      );
      mockDb.query.inventoryRequisitions.findFirst.mockResolvedValue(undefined);

      await service.exportInventoryIssuePdf(issueId);

      expect(renderPdf).toHaveBeenCalledWith(
        FormTemplateType.STOCK_OUT_SLIP,
        expect.objectContaining({
          requisition_code: '',
          department_name: '',
          requester_name: '',
          creator_name: '',
          approver_name: '',
          approver_date: '',
          poster_name: '',
          poster_date: '',
          job_code: '',
          // Không có phiếu lãnh thì nguồn là ghi chú của phiếu.
          source: 'Ghi chú phiếu',
        }),
      );
    });

    it('uses the requisition reason as the source for a non-production requisition', async () => {
      mockDb.query.inventoryRequisitions.findFirst.mockResolvedValue({
        ...approvedRequisition(),
        type: InventoryRequisitionType.OTHER,
        reason: 'Lãnh bảo trì',
      });

      await service.exportInventoryIssuePdf(issueId);

      expect(renderPdf).toHaveBeenCalledWith(
        FormTemplateType.STOCK_OUT_SLIP,
        expect.objectContaining({ source: 'Lãnh bảo trì' }),
      );
    });

    it('returns a PDF attachment named after the form and the issue code', async () => {
      const file = await service.exportInventoryIssuePdf(issueId);

      expect(file.getHeaders()).toMatchObject({
        type: 'application/pdf',
        disposition: 'attachment; filename="phieu-xuat-kho_PXK-2026-0001.pdf"',
      });
    });
  });
});
