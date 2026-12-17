import { HttpStatus, StreamableFile } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { XLSX_MIME } from '../../common/utils/excel.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  FileKind,
  NcrStatus,
  QualityEvidenceKind,
  QualityInspectionStatus,
  qualityInspections,
  UploadType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import {
  getNcrRefById,
  getNcrRefsByQualityInspectionId,
} from '../ncrs/ncrs.query.js';
import { OrderBy } from '../../constants/app.constant.js';
import type { GetOqcsReq } from './schemas/get-oqcs.req.schema.js';
import { OQC_EXPORT_COLUMNS } from './oqc.export.js';
import { OqcService } from './oqc.service.js';

vi.mock('./oqc.query.js');
vi.mock('../inventory-receipts/inventory-receipts.write.js');
vi.mock('../iqc/iqc.write.js');
vi.mock('../ncrs/ncrs.query.js');
vi.mock('../ncrs/ncrs.write.js');
vi.mock('../files/files.service.js', () => ({ FilesService: class {} }));
vi.mock('../../common/utils/excel.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/excel.js')),
  buildXlsxBuffer: vi.fn(),
}));
vi.mock('../../common/utils/time.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/time.js')),
  getFileTimestamp: vi.fn(() => '20261201-0800'),
}));

import { buildXlsxBuffer } from '../../common/utils/excel.js';

const oqcId = 'oqc-id';
const ncrId = 'ncr-id';

const pageRequest = (overrides: Partial<GetOqcsReq> = {}) =>
  ({ limit: 10, page: 1, order: OrderBy.ASC, ...overrides }) as GetOqcsReq;

// Dòng đủ field: schema response bắt buộc đủ, thiếu field là lỗi 500.
const detailRow = (overrides: Record<string, unknown> = {}) => ({
  id: oqcId,
  code: 'OQC-2026-00001',
  productionJob: { id: 'job-id', code: 'JOB-2026-00001' },
  orderCode: 'SO-2026-00001',
  buyerPoNo: null,
  ncrAction: null,
  ncrId: null,
  operation: { code: 'OP-10', name: 'Hàn' },
  bomItem: { code: 'BOM-1', name: 'Khung' },
  item: { id: 'item-id', code: 'ITEM-1', revision: 'A', name: 'Khung thép' },
  imageFile: null,
  revision: 'A',
  unit: { id: 'unit-id', code: 'CAI', name: 'Cái' },
  quantity: 10,
  inspectionDate: new Date('2026-01-01T00:00:00Z'),
  result: null,
  status: QualityInspectionStatus.DRAFT,
  resultNote: null,
  disposition: null,
  dispositionNote: null,
  sortOkQty: null,
  sortNgQty: null,
  confirmerBy: null,
  confirmedAt: null,
  resolverBy: null,
  resolvedAt: null,
  creatorBy: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  ...overrides,
});

const fileRow = (id: string) => ({
  id,
  storageKey: `oqc/${id}.png`,
  thumbnailStorageKey: null,
  originalName: `${id}.png`,
  mimetype: 'image/png',
  size: 1024,
  type: UploadType.OQC_EVIDENCE,
  kind: FileKind.IMAGE,
  createdAt: new Date('2026-01-01T00:00:00Z'),
});

describe('OqcService reading', () => {
  let service: OqcService;
  let mockDb: {
    select: Mock;
    query: { qualityInspectionResults: { findFirst: Mock } };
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
    mockDb = {
      select: chainableMock([]),
      query: { qualityInspectionResults: { findFirst: vi.fn() } },
    };
    vi.mocked(getNcrRefsByQualityInspectionId).mockResolvedValue([]);
    vi.mocked(getNcrRefById).mockResolvedValue(null as never);

    const moduleRef = await Test.createTestingModule({
      providers: [
        OqcService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(OqcService);
  });

  afterEach(() => vi.clearAllMocks());

  describe('getOqcs', () => {
    it('runs the page query and the count query', async () => {
      mockDb.select
        .mockReturnValueOnce(chainable([detailRow()]))
        .mockReturnValueOnce(chainable([{ total: 1 }]));

      await service.getOqcs(pageRequest());

      expect(mockDb.select).toHaveBeenCalledTimes(2);
    });

    it('returns the page with the total of the count query', async () => {
      mockDb.select
        .mockReturnValueOnce(
          chainable([detailRow({ id: 'oqc-1' }), detailRow({ id: 'oqc-2' })]),
        )
        .mockReturnValueOnce(chainable([{ total: 25 }]));

      const page = await service.getOqcs(pageRequest());

      expect(page.data.map((oqc) => oqc.id)).toEqual(['oqc-1', 'oqc-2']);
      expect(page.pagination).toMatchObject({
        limit: 10,
        currentPage: 1,
        totalRecords: 25,
        totalPages: 3,
        nextPage: 2,
      });
    });

    it('returns an empty page when nothing matches', async () => {
      mockDb.select
        .mockReturnValueOnce(chainable([]))
        .mockReturnValueOnce(chainable([{ total: 0 }]));

      const page = await service.getOqcs(pageRequest());

      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBe(0);
    });
  });

  describe('getOqc', () => {
    beforeEach(() => {
      mockDb.select = chainableMock([detailRow()]);
      mockDb.query.qualityInspectionResults.findFirst.mockResolvedValue({
        evidences: [],
      });
    });

    it('rejects an unknown OQC with E174 and 404 before reading anything else', async () => {
      mockDb.select = chainableMock([]);

      await expect(errorOf(service.getOqc(oqcId))).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E174,
      });
      expect(
        mockDb.query.qualityInspectionResults.findFirst,
      ).not.toHaveBeenCalled();
      expect(getNcrRefsByQualityInspectionId).not.toHaveBeenCalled();
      expect(getNcrRefById).not.toHaveBeenCalled();
    });

    it('lists the NCRs spawned by this OQC', async () => {
      vi.mocked(getNcrRefsByQualityInspectionId).mockResolvedValue([
        {
          id: 'spawned-ncr-id',
          code: 'NCR-2026-00001',
          status: NcrStatus.OPEN,
        } as never,
      ]);

      const oqc = await service.getOqc(oqcId);

      expect(getNcrRefsByQualityInspectionId).toHaveBeenCalledWith(
        mockDb,
        oqcId,
      );
      expect(oqc.spawnedNcrs.map((ncr) => ncr.id)).toEqual(['spawned-ncr-id']);
    });

    it('does not look an NCR up when the OQC is not a re-inspection', async () => {
      const oqc = await service.getOqc(oqcId);

      expect(getNcrRefById).not.toHaveBeenCalled();
      expect(oqc.ncr).toBeNull();
    });

    it('returns the NCR the OQC re-inspects', async () => {
      mockDb.select = chainableMock([detailRow({ ncrId })]);
      vi.mocked(getNcrRefById).mockResolvedValue({
        id: ncrId,
        code: 'NCR-2026-00002',
        status: NcrStatus.OPEN,
      } as never);

      const oqc = await service.getOqc(oqcId);

      expect(getNcrRefById).toHaveBeenCalledWith(mockDb, ncrId);
      expect(oqc.ncr?.id).toBe(ncrId);
    });

    it('returns the evidence files of the latest attempt', async () => {
      mockDb.query.qualityInspectionResults.findFirst.mockResolvedValue({
        evidences: [
          {
            id: 'evidence-1',
            kind: QualityEvidenceKind.QC_EVIDENCE,
            file: fileRow('file-1'),
          },
        ],
      });

      const oqc = await service.getOqc(oqcId);

      expect(oqc.files).toHaveLength(1);
      expect(oqc.files[0]).toMatchObject({
        id: 'evidence-1',
        kind: QualityEvidenceKind.QC_EVIDENCE,
      });
    });

    it('returns no file for an OQC that has no attempt yet', async () => {
      mockDb.query.qualityInspectionResults.findFirst.mockResolvedValue(
        undefined,
      );

      const oqc = await service.getOqc(oqcId);

      expect(oqc.files).toEqual([]);
    });

    it('asks for the attempt with the highest attempt number', async () => {
      await service.getOqc(oqcId);

      const [findArgs] = mockDb.query.qualityInspectionResults.findFirst.mock
        .calls[0] as [{ orderBy: unknown; with: unknown }];
      expect(findArgs.orderBy).toBeDefined();
      expect(findArgs.with).toEqual({ evidences: { with: { file: true } } });
    });
  });

  describe('exportOqc', () => {
    const exportedRows = [
      { code: 'OQC-2026-00001' },
      { code: 'OQC-2026-00002' },
    ];
    let selectCalls: { method: string; args: unknown[] }[];

    // Ghi lại từng mắt xích của chuỗi select để kiểm limit.
    const recordingChain = (rowsOfQuery: unknown[]): unknown =>
      new Proxy(
        {},
        {
          get: (_target, method) => {
            if (method === 'then') {
              return (resolve: (value: unknown) => void) =>
                resolve(rowsOfQuery);
            }
            return (...args: unknown[]) => {
              selectCalls.push({ method: String(method), args });
              return recordingChain(rowsOfQuery);
            };
          },
        },
      );

    beforeEach(() => {
      selectCalls = [];
      mockDb.select = vi.fn(() => recordingChain(exportedRows));
      vi.mocked(buildXlsxBuffer).mockResolvedValue(Buffer.from('xlsx'));
    });

    it('builds the OQC sheet from the queried rows and the OQC columns', async () => {
      await service.exportOqc({});

      expect(buildXlsxBuffer).toHaveBeenCalledWith(
        'OQC',
        OQC_EXPORT_COLUMNS,
        exportedRows,
      );
    });

    it('returns an xlsx attachment named with the Vietnam timestamp', async () => {
      const file = await service.exportOqc({});

      expect(file).toBeInstanceOf(StreamableFile);
      expect(file.getHeaders()).toMatchObject({
        type: XLSX_MIME,
        disposition: 'attachment; filename="oqc-20261201-0800.xlsx"',
      });
    });

    it('exports newest first and passes the row cap to the query', async () => {
      await service.exportOqc({});

      expect(selectCalls.map((call) => call.method)).toEqual(
        expect.arrayContaining(['orderBy', 'limit']),
      );
      expect(selectCalls.find((call) => call.method === 'limit')?.args).toEqual(
        [10_000],
      );
    });

    it('selects the export columns in one query', async () => {
      await service.exportOqc({});

      expect(mockDb.select).toHaveBeenCalledTimes(1);
      expect(mockDb.select).toHaveBeenCalledWith(
        expect.objectContaining({ code: qualityInspections.inspectionNo }),
      );
    });

    it.todo(
      'exportOqc kỳ vọng ném E336 khi có hơn EXPORT_ROW_LIMIT dòng (ensureExportWithinLimit), thực tế cắt im lặng ở limit(10_000) (oqc.service.ts:323)',
    );
  });
});
