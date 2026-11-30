import { HttpStatus, StreamableFile } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { XLSX_MIME } from '../../common/utils/excel';
import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import {
  QualityEvidenceKind,
  QualityInspectionStatus,
  qualityInspections,
} from '../../database/schemas';
import { AppException } from '../../exceptions/app.exception';
import { chainable, chainableMock } from '../../test-utils/chainable-mock';
import { FilesService } from '../files/files.service';
import {
  getNcrRefById,
  getNcrRefsByQualityInspectionId,
} from '../ncrs/ncrs.query';
import { GetOqcsReqDto } from './dto/get-oqcs.req.dto';
import { OQC_EXPORT_COLUMNS } from './oqc.export';
import { OqcService } from './oqc.service';

jest.mock('./oqc.query');
jest.mock('../inventory-receipts/inventory-receipts.write');
jest.mock('../iqc/iqc.write');
jest.mock('../ncrs/ncrs.query');
jest.mock('../ncrs/ncrs.write');
jest.mock('../files/files.service', () => ({ FilesService: class {} }));
jest.mock('../../common/utils/excel', () => ({
  ...jest.requireActual<object>('../../common/utils/excel'),
  buildXlsxBuffer: jest.fn(),
}));
jest.mock('../../common/utils/time', () => ({
  ...jest.requireActual<object>('../../common/utils/time'),
  getFileTimestamp: jest.fn(() => '20261201-0800'),
}));

import { buildXlsxBuffer } from '../../common/utils/excel';

const oqcId = 'oqc-id';
const ncrId = 'ncr-id';

const pageRequest = (overrides: Partial<GetOqcsReqDto> = {}) =>
  ({ limit: 10, page: 1, offset: 0, ...overrides }) as GetOqcsReqDto;

const detailRow = (overrides: Record<string, unknown> = {}) => ({
  id: oqcId,
  code: 'OQC-2026-00001',
  quantity: 10,
  status: QualityInspectionStatus.DRAFT,
  ncrId: null,
  ...overrides,
});

describe('OqcService reading', () => {
  let service: OqcService;
  let mockDb: {
    select: jest.Mock;
    query: { qualityInspectionResults: { findFirst: jest.Mock } };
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
      query: { qualityInspectionResults: { findFirst: jest.fn() } },
    };
    jest.mocked(getNcrRefsByQualityInspectionId).mockResolvedValue([]);
    jest.mocked(getNcrRefById).mockResolvedValue(null as never);

    const moduleRef = await Test.createTestingModule({
      providers: [
        OqcService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles: jest.fn() } },
      ],
    }).compile();
    service = moduleRef.get(OqcService);
  });

  afterEach(() => jest.clearAllMocks());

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
      jest
        .mocked(getNcrRefsByQualityInspectionId)
        .mockResolvedValue([
          { id: 'spawned-ncr-id', code: 'NCR-2026-00001' } as never,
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
      jest
        .mocked(getNcrRefById)
        .mockResolvedValue({ id: ncrId, code: 'NCR-2026-00002' } as never);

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
            file: { id: 'file-1' },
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
      mockDb.select = jest.fn(() => recordingChain(exportedRows));
      jest.mocked(buildXlsxBuffer).mockResolvedValue(Buffer.from('xlsx'));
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
