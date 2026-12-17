import { HttpStatus, StreamableFile } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { buildXlsxBuffer, XLSX_MIME } from '../../common/utils/excel.js';
import { OrderBy } from '../../constants/app.constant.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  FileKind,
  IqcResult,
  QualityEvidenceKind,
  QualityInspectionStatus,
  UploadType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { SupplierReturnsService } from '../supplier-returns/supplier-returns.service.js';
import { IQC_EXPORT_COLUMNS } from './iqc.export.js';
import { IqcService } from './iqc.service.js';

vi.mock('../supplier-returns/supplier-returns.service.js', () => ({
  SupplierReturnsService: class {},
}));
vi.mock('../files/files.service.js', () => ({ FilesService: class {} }));
vi.mock('../../common/utils/excel.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/excel.js')),
  buildXlsxBuffer: vi.fn(),
}));

const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    const exception = error as AppException;
    return {
      status: exception.getStatus(),
      errorCode: (exception.getResponse() as { errorCode?: string }).errorCode,
    };
  }
  throw new Error('expected the call to throw');
};

// Dòng đủ field: schema response bắt buộc đủ, thiếu field là lỗi 500.
const unitRow = { id: 'unit-id', code: 'CAI', name: 'Cái' };
const itemRow = {
  id: 'item-id',
  code: 'ITEM-1',
  revision: 'A',
  name: 'Vật tư 1',
  imageFile: null,
};
const fileRow = (id: string) => ({
  id,
  storageKey: `iqc/${id}.png`,
  thumbnailStorageKey: null,
  originalName: `${id}.png`,
  mimetype: 'image/png',
  size: 1024,
  type: UploadType.IQC_EVIDENCE,
  kind: FileKind.IMAGE,
  createdAt: new Date('2026-01-01T00:00:00Z'),
});
const iqcRow = {
  id: 'iqc-id',
  code: 'IQC-2026-00001',
  inventoryReceipt: null,
  outsourcingReceipt: null,
  productionJob: null,
  productionJobOperation: null,
  purchaseOrder: null,
  supplier: null,
  partner: null,
  itemCode: 'ITEM-1',
  itemName: 'Vật tư 1',
  item: itemRow,
  unit: unitRow,
  quantity: 10,
  inspectionDate: new Date('2026-01-01T00:00:00Z'),
  result: IqcResult.FAIL,
  disposition: null,
  status: QualityInspectionStatus.COMPLETED,
  reason: null,
  note: null,
  resultNote: null,
  dispositionNote: null,
  sortOkQty: null,
  sortNgQty: null,
  confirmerBy: null,
  confirmedAt: null,
  resolverBy: null,
  resolvedAt: null,
  creatorBy: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z'),
};

describe('IqcService read', () => {
  let service: IqcService;
  let mockDb: {
    select: Mock;
    query: {
      qualityInspectionResults: { findFirst: Mock };
      supplierReturns: { findFirst: Mock };
    };
  };

  const iqcId = 'iqc-id';

  beforeEach(async () => {
    vi.clearAllMocks();
    mockDb = {
      select: vi.fn(),
      query: {
        qualityInspectionResults: { findFirst: vi.fn() },
        supplierReturns: { findFirst: vi.fn() },
      },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        IqcService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: {} },
        { provide: SupplierReturnsService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(IqcService);
  });

  describe('getIqc', () => {
    const inspectionRow = iqcRow;

    it('rejects an unknown IQC with 404 E138 and reads nothing else', async () => {
      mockDb.select.mockReturnValueOnce(chainable([]));

      expect(await errorOf(service.getIqc(iqcId))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E138,
      });
      expect(
        mockDb.query.qualityInspectionResults.findFirst,
      ).not.toHaveBeenCalled();
      expect(mockDb.query.supplierReturns.findFirst).not.toHaveBeenCalled();
    });

    it('reads the latest attempt and the latest supplier return of this IQC', async () => {
      mockDb.select.mockReturnValueOnce(chainable([inspectionRow]));
      mockDb.query.qualityInspectionResults.findFirst.mockResolvedValue(
        undefined,
      );
      mockDb.query.supplierReturns.findFirst.mockResolvedValue(undefined);

      await service.getIqc(iqcId);

      expect(
        mockDb.query.qualityInspectionResults.findFirst,
      ).toHaveBeenCalledTimes(1);
      expect(mockDb.query.supplierReturns.findFirst).toHaveBeenCalledTimes(1);
      expect(
        mockDb.query.supplierReturns.findFirst.mock.calls[0] as unknown[],
      ).toEqual([
        expect.objectContaining({
          columns: { id: true, code: true, status: true },
        }),
      ]);
    });

    it('splits the latest attempt evidence by kind', async () => {
      mockDb.select.mockReturnValueOnce(chainable([inspectionRow]));
      mockDb.query.qualityInspectionResults.findFirst.mockResolvedValue({
        evidences: [
          {
            id: 'e1',
            kind: QualityEvidenceKind.QC_EVIDENCE,
            file: fileRow('f1'),
          },
          {
            id: 'e2',
            kind: QualityEvidenceKind.DISPOSITION_EVIDENCE,
            file: fileRow('f2'),
          },
          {
            id: 'e3',
            kind: QualityEvidenceKind.QC_EVIDENCE,
            file: fileRow('f3'),
          },
        ],
      });
      mockDb.query.supplierReturns.findFirst.mockResolvedValue(undefined);

      const detail = await service.getIqc(iqcId);

      expect(detail.qcEvidence.map((evidence) => evidence.id)).toEqual([
        'e1',
        'e3',
      ]);
      expect(detail.dispositionEvidence.map((evidence) => evidence.id)).toEqual(
        ['e2'],
      );
    });

    it('returns empty evidence and a null supplier return for an IQC with no attempt', async () => {
      mockDb.select.mockReturnValueOnce(chainable([inspectionRow]));
      mockDb.query.qualityInspectionResults.findFirst.mockResolvedValue(
        undefined,
      );
      mockDb.query.supplierReturns.findFirst.mockResolvedValue(undefined);

      const detail = await service.getIqc(iqcId);

      expect(detail.qcEvidence).toEqual([]);
      expect(detail.dispositionEvidence).toEqual([]);
      expect(detail.supplierReturn).toBeNull();
    });

    it('attaches the supplier return and puts the unit inside the item', async () => {
      mockDb.select.mockReturnValueOnce(chainable([inspectionRow]));
      mockDb.query.qualityInspectionResults.findFirst.mockResolvedValue(
        undefined,
      );
      mockDb.query.supplierReturns.findFirst.mockResolvedValue({
        id: 'return-id',
        code: 'SR-2026-00001',
        status: 'DRAFT',
      });

      const detail = await service.getIqc(iqcId);

      expect(detail.supplierReturn).toMatchObject({
        id: 'return-id',
        code: 'SR-2026-00001',
      });
      expect(detail.item).toMatchObject({
        id: 'item-id',
        unit: { name: 'Cái' },
      });
      expect(detail).not.toHaveProperty('unit');
    });

    it('keeps the item null for an OS-IN COMPONENT lot and reads the snapshot name', async () => {
      mockDb.select.mockReturnValueOnce(
        chainable([{ ...inspectionRow, item: null, unit: null }]),
      );
      mockDb.query.qualityInspectionResults.findFirst.mockResolvedValue(
        undefined,
      );
      mockDb.query.supplierReturns.findFirst.mockResolvedValue(undefined);

      const detail = await service.getIqc(iqcId);

      expect(detail.item).toBeNull();
      expect(detail.itemCode).toBe('ITEM-1');
    });
  });

  describe('getIqcs', () => {
    it('merges the unit into the item and wraps the page with its total', async () => {
      mockDb.select
        .mockReturnValueOnce(
          chainable([
            iqcRow,
            {
              ...iqcRow,
              id: 'iqc-2',
              code: 'IQC-2026-00002',
              item: null,
              unit: null,
            },
          ]),
        )
        .mockReturnValueOnce(chainable([{ total: 12 }]));

      const page = await service.getIqcs({
        limit: 2,
        page: 1,
        order: OrderBy.ASC,
      });

      expect(mockDb.select).toHaveBeenCalledTimes(2);
      expect(page.data).toHaveLength(2);
      expect(page.data[0].item).toMatchObject({
        id: 'item-id',
        unit: { name: 'Cái' },
      });
      expect(page.data[1].item).toBeNull();
      expect(page.pagination).toMatchObject({
        totalRecords: 12,
        totalPages: 6,
        currentPage: 1,
        limit: 2,
      });
    });
  });

  describe('getIqcStats', () => {
    it('returns the aggregated counts of the single stats row', async () => {
      mockDb.select.mockReturnValueOnce(
        chainable([
          {
            total: 9,
            cancelled: 1,
            notInspected: 2,
            pass: 3,
            fail: 4,
            pending: 1,
            waitingReturn: 2,
            completed: 5,
            leakedColumn: 'x',
          },
        ]),
      );

      const stats = await service.getIqcStats();

      expect(stats).toEqual({
        total: 9,
        cancelled: 1,
        notInspected: 2,
        pass: 3,
        fail: 4,
        pending: 1,
        waitingReturn: 2,
        completed: 5,
      });
    });
  });

  describe('exportIqc', () => {
    it('builds the IQC sheet from the exported rows and returns an attachment', async () => {
      const exportedRows = [{ code: 'IQC-2026-00001' }];
      const buffer = Buffer.from('xlsx');
      mockDb.select.mockReturnValueOnce(chainable(exportedRows));
      vi.mocked(buildXlsxBuffer).mockResolvedValue(buffer);

      const file = await service.exportIqc({});

      expect(buildXlsxBuffer).toHaveBeenCalledWith(
        'IQC',
        IQC_EXPORT_COLUMNS,
        exportedRows,
      );
      expect(file).toBeInstanceOf(StreamableFile);
      expect(file.getHeaders()).toMatchObject({
        type: XLSX_MIME,
        disposition: expect.stringMatching(
          /^attachment; filename="iqc-.+\.xlsx"$/,
        ) as string,
      });
    });

    it.todo(
      'exportIqc kỳ vọng ném E336 (ensureExportWithinLimit) khi vượt trần dòng, thực tế .limit(10000) cắt im lặng',
    );
  });
});
