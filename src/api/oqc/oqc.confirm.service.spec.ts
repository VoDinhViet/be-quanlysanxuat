import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  IqcResult,
  OqcDisposition,
  QualityEvidenceKind,
  QualityInspectionStatus,
  QualityInspectionType,
  qualityInspectionResults,
  qualityInspections,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { FilesService } from '../files/files.service.js';
import { createProductionReceiptForJob } from '../inventory-receipts/production-receipts.write.js';
import { linkQcFiles } from '../iqc/iqc.write.js';
import { closeNcrAfterOqc, createNcrFromOqc } from '../ncrs/ncrs.write.js';
import type { ConfirmOqcReq } from './schemas/confirm-oqc.req.schema.js';
import { OqcService } from './oqc.service.js';
import { getReceivableOqcQuantitiesByJobId } from './oqc.query.js';
import { syncJobStatus } from '../production-jobs/production-job-status.js';

vi.mock('./oqc.query.js');
vi.mock('../production-jobs/production-job-status.js', () => ({
  syncJobStatus: vi.fn(),
}));
vi.mock('../inventory-receipts/production-receipts.write.js');
vi.mock('../iqc/iqc.write.js');
vi.mock('../ncrs/ncrs.query.js');
vi.mock('../ncrs/ncrs.write.js');
vi.mock('../files/files.service.js', () => ({ FilesService: class {} }));

const oqcId = 'oqc-id';
const userId = 'user-id';
const jobId = 'job-id';
const attemptId = 'attempt-id';
const lotQuantity = 10;
const requestedAt = new Date('2026-12-01T01:00:00Z');

type LockedRow = {
  startedAt: Date | null;
  approvedAt: Date | null;
  status: QualityInspectionStatus;
  attemptCount: number;
  productionJobId: string | null;
};

const lockedRow = (overrides: Partial<LockedRow> = {}): LockedRow => ({
  startedAt: null,
  approvedAt: null,
  status: QualityInspectionStatus.DRAFT,
  attemptCount: 0,
  productionJobId: jobId,
  ...overrides,
});

const confirmBody = (overrides: Partial<ConfirmOqcReq> = {}) => ({
  result: IqcResult.PASS,
  ...overrides,
});

describe('OqcService confirmOqc', () => {
  let service: OqcService;
  let mockDb: {
    query: { qualityInspections: { findFirst: Mock } };
    transaction: Mock;
  };
  let tx: { select: Mock; insert: Mock; update: Mock };
  let lockForUpdate: Mock;
  let insertValues: Mock;
  let setValues: Mock;
  let linkFiles: Mock;
  let callOrder: string[];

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
  const attemptValues = () => (insertValues.mock.calls[0] as unknown[])[0];
  const mirrorValues = () => (setValues.mock.calls[0] as unknown[])[0];
  const expectNothingWritten = () => {
    expect(linkFiles).not.toHaveBeenCalled();
    expect(mockDb.transaction).not.toHaveBeenCalled();
    expect(tx.insert).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
  };
  const expectNoDownstreamEffect = () => {
    expect(createProductionReceiptForJob).not.toHaveBeenCalled();
    expect(syncJobStatus).not.toHaveBeenCalled();
    expect(closeNcrAfterOqc).not.toHaveBeenCalled();
    expect(createNcrFromOqc).not.toHaveBeenCalled();
  };

  beforeEach(async () => {
    callOrder = [];
    lockForUpdate = vi.fn().mockResolvedValue([lockedRow()]);
    insertValues = vi.fn(() => ({
      returning: vi.fn().mockResolvedValue([{ id: attemptId }]),
    }));
    setValues = vi.fn(() => ({
      where: vi.fn().mockResolvedValue(undefined),
    }));
    tx = {
      select: vi.fn(() => ({
        from: () => ({ where: () => ({ for: lockForUpdate }) }),
      })),
      insert: vi.fn(() => ({ values: insertValues })),
      update: vi.fn(() => ({ set: setValues })),
    };
    linkFiles = vi.fn().mockResolvedValue(undefined);
    mockDb = {
      query: {
        qualityInspections: {
          findFirst: vi.fn().mockResolvedValue({
            quantity: lotQuantity,
            requestedAt,
            status: QualityInspectionStatus.DRAFT,
          }),
        },
      },
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    vi.mocked(getReceivableOqcQuantitiesByJobId).mockResolvedValue({
      okQty: 8,
      ngQty: 0,
    });
    vi.mocked(createProductionReceiptForJob).mockImplementation(() => {
      callOrder.push('receipt');
      return Promise.resolve();
    });
    vi.mocked(syncJobStatus).mockImplementation(() => {
      callOrder.push('closeJob');
      return Promise.resolve();
    });
    vi.mocked(closeNcrAfterOqc).mockImplementation(() => {
      callOrder.push('closeNcr');
      return Promise.resolve();
    });
    vi.mocked(createNcrFromOqc).mockImplementation(() => {
      callOrder.push('createNcr');
      return Promise.resolve();
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        OqcService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles } },
      ],
    }).compile();
    service = moduleRef.get(OqcService);
  });

  afterEach(() => vi.resetAllMocks());

  describe('checks before anything is written', () => {
    it('rejects an unknown OQC with E174 and 404', async () => {
      mockDb.query.qualityInspections.findFirst.mockResolvedValue(undefined);

      await expect(
        errorOf(service.confirmOqc(oqcId, confirmBody(), userId)),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E174,
      });
      expectNothingWritten();
    });

    it('rejects a COMPLETED OQC with E177 and 409', async () => {
      mockDb.query.qualityInspections.findFirst.mockResolvedValue({
        quantity: lotQuantity,
        requestedAt,
        status: QualityInspectionStatus.COMPLETED,
      });

      await expect(
        errorOf(service.confirmOqc(oqcId, confirmBody(), userId)),
      ).resolves.toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E177,
      });
      expectNothingWritten();
    });

    it.each([
      QualityInspectionStatus.PENDING,
      QualityInspectionStatus.IN_PROGRESS,
    ])('lets a %s OQC be confirmed again', async (status) => {
      mockDb.query.qualityInspections.findFirst.mockResolvedValue({
        quantity: lotQuantity,
        requestedAt,
        status,
      });

      await service.confirmOqc(oqcId, confirmBody(), userId);

      expect(insertValues).toHaveBeenCalledTimes(1);
    });
  });

  describe('sort split validation', () => {
    it.each([
      [{ disposition: OqcDisposition.REWORK, ngQty: 5 }],
      [{ disposition: OqcDisposition.SCRAP, ngQty: 5 }],
      [{ disposition: OqcDisposition.REWORK, okQty: 0 }],
      [{ ngQty: 3 }],
    ])(
      'rejects a split without SORT on a FAIL (%j) with E353 and 400',
      async (extra) => {
        await expect(
          errorOf(
            service.confirmOqc(
              oqcId,
              confirmBody({ result: IqcResult.FAIL, ...extra }),
              userId,
            ),
          ),
        ).resolves.toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E353,
        });
        expectNothingWritten();
      },
    );

    it.each([[{ okQty: 10 }], [{ ngQty: 10 }], [{}]])(
      'requires both quantities for SORT (%j) with E348 and 400',
      async (split) => {
        await expect(
          errorOf(
            service.confirmOqc(
              oqcId,
              confirmBody({
                result: IqcResult.FAIL,
                disposition: OqcDisposition.SORT,
                ...split,
              }),
              userId,
            ),
          ),
        ).resolves.toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E348,
        });
        expectNothingWritten();
      },
    );

    it.each([
      [4, 5],
      [6, 5],
      [0, 0],
    ])(
      'rejects a split of %d OK and %d NG that does not add up to the lot with E347 and 400',
      async (okQty, ngQty) => {
        await expect(
          errorOf(
            service.confirmOqc(
              oqcId,
              confirmBody({
                result: IqcResult.FAIL,
                disposition: OqcDisposition.SORT,
                okQty,
                ngQty,
              }),
              userId,
            ),
          ),
        ).resolves.toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E347,
        });
        expectNothingWritten();
      },
    );

    it('accepts a split that adds up to the lot despite float rounding', async () => {
      mockDb.query.qualityInspections.findFirst.mockResolvedValue({
        quantity: 0.3,
        requestedAt,
        status: QualityInspectionStatus.DRAFT,
      });

      await service.confirmOqc(
        oqcId,
        confirmBody({
          result: IqcResult.FAIL,
          disposition: OqcDisposition.SORT,
          okQty: 0.1,
          ngQty: 0.2,
        }),
        userId,
      );

      expect(insertValues).toHaveBeenCalledTimes(1);
    });

    it('accepts a split with nothing OK or nothing NG', async () => {
      await service.confirmOqc(
        oqcId,
        confirmBody({
          result: IqcResult.FAIL,
          disposition: OqcDisposition.SORT,
          okQty: 0,
          ngQty: lotQuantity,
        }),
        userId,
      );

      expect(attemptValues()).toMatchObject({ okQty: 0, ngQty: 10 });
    });

    it('ignores split quantities sent with PASS and stores them as null', async () => {
      await service.confirmOqc(
        oqcId,
        confirmBody({ okQty: 4, ngQty: 6 }),
        userId,
      );

      expect(attemptValues()).toMatchObject({
        okQty: null,
        ngQty: null,
      });
      expect(mirrorValues()).toMatchObject({
        okQty: null,
        ngQty: null,
      });
      expect(createNcrFromOqc).not.toHaveBeenCalled();
    });
  });

  describe('row lock (the real guard of E177)', () => {
    it('locks the OQC row inside the transaction', async () => {
      await service.confirmOqc(oqcId, confirmBody(), userId);

      expect(lockForUpdate).toHaveBeenCalledWith('update');
    });

    it('rejects with E177 when another confirm completed the row first', async () => {
      lockForUpdate.mockResolvedValue([
        lockedRow({ status: QualityInspectionStatus.COMPLETED }),
      ]);

      await expect(
        errorOf(service.confirmOqc(oqcId, confirmBody(), userId)),
      ).resolves.toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E177,
      });
      expect(tx.insert).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
      expectNoDownstreamEffect();
    });

    it('rejects with E177 when the row vanished before the lock', async () => {
      lockForUpdate.mockResolvedValue([]);

      await expect(
        errorOf(service.confirmOqc(oqcId, confirmBody(), userId)),
      ).resolves.toMatchObject({ errorCode: ErrorCode.E177 });
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('has already linked the files by the time the lock fails', async () => {
      lockForUpdate.mockResolvedValue([]);

      await errorOf(
        service.confirmOqc(
          oqcId,
          confirmBody({ qcEvidenceFileIds: ['file-1'] }),
          userId,
        ),
      );

      expect(linkFiles).toHaveBeenCalledWith(['file-1']);
    });
  });

  describe('files', () => {
    it('validates the QC and disposition evidence files before the transaction', async () => {
      await service.confirmOqc(
        oqcId,
        confirmBody({
          result: IqcResult.FAIL,
          qcEvidenceFileIds: ['qc-1', 'qc-2'],
          dispositionEvidenceFileIds: ['disposition-1'],
        }),
        userId,
      );

      expect(linkFiles).toHaveBeenCalledWith(['qc-1', 'qc-2', 'disposition-1']);
      expect(linkFiles.mock.invocationCallOrder[0]).toBeLessThan(
        mockDb.transaction.mock.invocationCallOrder[0],
      );
    });

    it('links no file when the request has none', async () => {
      await service.confirmOqc(oqcId, confirmBody(), userId);

      expect(linkFiles).toHaveBeenCalledWith([]);
    });

    it('attaches both evidence kinds to the new attempt for a FAIL', async () => {
      await service.confirmOqc(
        oqcId,
        confirmBody({
          result: IqcResult.FAIL,
          disposition: OqcDisposition.ACCEPT,
          okQty: 8,
          ngQty: 2,
          qcEvidenceFileIds: ['qc-1'],
          dispositionEvidenceFileIds: ['disposition-1'],
        }),
        userId,
      );

      expect(linkQcFiles).toHaveBeenNthCalledWith(
        1,
        tx,
        attemptId,
        QualityEvidenceKind.QC_EVIDENCE,
        ['qc-1'],
      );
      expect(linkQcFiles).toHaveBeenNthCalledWith(
        2,
        tx,
        attemptId,
        QualityEvidenceKind.DISPOSITION_EVIDENCE,
        ['disposition-1'],
      );
    });

    it('drops the disposition evidence rows on a PASS but still validates the files', async () => {
      await service.confirmOqc(
        oqcId,
        confirmBody({
          qcEvidenceFileIds: ['qc-1'],
          dispositionEvidenceFileIds: ['disposition-1'],
        }),
        userId,
      );

      expect(linkFiles).toHaveBeenCalledWith(['qc-1', 'disposition-1']);
      expect(linkQcFiles).toHaveBeenNthCalledWith(
        2,
        tx,
        attemptId,
        QualityEvidenceKind.DISPOSITION_EVIDENCE,
        [],
      );
    });

    it('attaches empty lists when the request carries no file ids', async () => {
      await service.confirmOqc(oqcId, confirmBody(), userId);

      expect(linkQcFiles).toHaveBeenNthCalledWith(
        1,
        tx,
        attemptId,
        QualityEvidenceKind.QC_EVIDENCE,
        [],
      );
    });
  });

  describe('what an attempt writes', () => {
    it('inserts the attempt and mirrors it on the OQC row for a PASS', async () => {
      await service.confirmOqc(
        oqcId,
        confirmBody({ resultNote: 'Đạt toàn bộ' }),
        userId,
      );

      expect(tx.insert).toHaveBeenCalledWith(qualityInspectionResults);
      expect(attemptValues()).toEqual({
        decision: IqcResult.PASS,
        decisionNote: 'Đạt toàn bộ',
        disposition: null,
        dispositionNote: null,
        okQty: null,
        ngQty: null,
        qualityInspectionId: oqcId,
        inspectionType: QualityInspectionType.OQC,
        quantity: lotQuantity,
        attemptNo: 1,
        inspectedAt: requestedAt,
        resultingStatus: QualityInspectionStatus.COMPLETED,
        inspectedBy: userId,
      });
      expect(tx.update).toHaveBeenCalledWith(qualityInspections);
      expect(mirrorValues()).toMatchObject({
        decision: IqcResult.PASS,
        decisionNote: 'Đạt toàn bộ',
        disposition: null,
        requestedAt,
        status: QualityInspectionStatus.COMPLETED,
        attemptCount: 1,
      });
    });

    it('numbers the attempt after the locked attempt count', async () => {
      lockForUpdate.mockResolvedValue([
        lockedRow({
          attemptCount: 2,
          status: QualityInspectionStatus.PENDING,
        }),
      ]);

      await service.confirmOqc(oqcId, confirmBody(), userId);

      expect(attemptValues()).toMatchObject({ attemptNo: 3 });
      expect(mirrorValues()).toMatchObject({ attemptCount: 3 });
    });

    it('uses the inspection date of the request instead of the requested date', async () => {
      const inspectionDate = new Date('2026-12-02T08:00:00Z');

      await service.confirmOqc(oqcId, confirmBody({ inspectionDate }), userId);

      expect(attemptValues()).toMatchObject({ inspectedAt: inspectionDate });
      expect(mirrorValues()).toMatchObject({ requestedAt: inspectionDate });
    });

    it('stores the disposition, its note and the split of a FAIL with SORT', async () => {
      await service.confirmOqc(
        oqcId,
        confirmBody({
          result: IqcResult.FAIL,
          resultNote: 'Lỗi trầy',
          disposition: OqcDisposition.SORT,
          dispositionNote: 'Sàng lọc lại',
          okQty: 7,
          ngQty: 3,
        }),
        userId,
      );

      const expected = {
        decision: IqcResult.FAIL,
        decisionNote: 'Lỗi trầy',
        disposition: OqcDisposition.SORT,
        dispositionNote: 'Sàng lọc lại',
        okQty: 7,
        ngQty: 3,
      };
      expect(attemptValues()).toMatchObject(expected);
      expect(mirrorValues()).toMatchObject(expected);
    });

    it('clears the disposition and its note when a PASS is sent with them', async () => {
      await service.confirmOqc(
        oqcId,
        confirmBody({
          disposition: OqcDisposition.SCRAP,
          dispositionNote: 'Ghi nhầm',
        }),
        userId,
      );

      expect(attemptValues()).toMatchObject({
        disposition: null,
        dispositionNote: null,
      });
      expect(mirrorValues()).toMatchObject({
        disposition: null,
        dispositionNote: null,
      });
    });

    it('stores null notes when the request leaves them out', async () => {
      await service.confirmOqc(
        oqcId,
        confirmBody({ result: IqcResult.FAIL }),
        userId,
      );

      expect(attemptValues()).toMatchObject({
        decisionNote: null,
        dispositionNote: null,
        disposition: null,
      });
    });
  });

  describe('resulting status', () => {
    it.each([
      [IqcResult.PASS, undefined, QualityInspectionStatus.COMPLETED],
      [
        IqcResult.PASS,
        OqcDisposition.REWORK,
        QualityInspectionStatus.COMPLETED,
      ],
      [IqcResult.FAIL, undefined, QualityInspectionStatus.PENDING],
      [
        IqcResult.FAIL,
        OqcDisposition.ACCEPT,
        QualityInspectionStatus.COMPLETED,
      ],
      [IqcResult.FAIL, OqcDisposition.SCRAP, QualityInspectionStatus.COMPLETED],
      [
        IqcResult.FAIL,
        OqcDisposition.REWORK,
        QualityInspectionStatus.IN_PROGRESS,
      ],
    ])(
      'maps %s with disposition %s to %s',
      async (result, disposition, expectedStatus) => {
        await service.confirmOqc(
          oqcId,
          confirmBody({
            result,
            disposition,
            ...(disposition === OqcDisposition.ACCEPT && {
              okQty: 8,
              ngQty: 2,
            }),
          }),
          userId,
        );

        expect(attemptValues()).toMatchObject({
          resultingStatus: expectedStatus,
        });
        expect(mirrorValues()).toMatchObject({ status: expectedStatus });
      },
    );

    it('completes a FAIL with SORT', async () => {
      await service.confirmOqc(
        oqcId,
        confirmBody({
          result: IqcResult.FAIL,
          disposition: OqcDisposition.SORT,
          okQty: 10,
          ngQty: 0,
        }),
        userId,
      );

      expect(mirrorValues()).toMatchObject({
        status: QualityInspectionStatus.COMPLETED,
      });
    });
  });

  describe('audit columns', () => {
    it('stamps the inspector and start time on the first confirm', async () => {
      await service.confirmOqc(oqcId, confirmBody(), userId);

      expect(mirrorValues()).toMatchObject({
        inspectedBy: userId,
        startedAt: expect.any(Date) as Date,
      });
    });

    it('keeps the inspector and start time of an earlier confirm', async () => {
      lockForUpdate.mockResolvedValue([
        lockedRow({
          startedAt: new Date('2026-12-01T02:00:00Z'),
          attemptCount: 1,
          status: QualityInspectionStatus.PENDING,
        }),
      ]);

      await service.confirmOqc(oqcId, confirmBody(), userId);

      expect(mirrorValues()).not.toHaveProperty('inspectedBy');
      expect(mirrorValues()).not.toHaveProperty('startedAt');
    });

    it('stamps the approver on the first disposition', async () => {
      await service.confirmOqc(
        oqcId,
        confirmBody({
          result: IqcResult.FAIL,
          disposition: OqcDisposition.ACCEPT,
          okQty: 8,
          ngQty: 2,
        }),
        userId,
      );

      expect(mirrorValues()).toMatchObject({
        approvedBy: userId,
        approvedAt: expect.any(Date) as Date,
      });
    });

    it('keeps the approver of an earlier disposition', async () => {
      lockForUpdate.mockResolvedValue([
        lockedRow({
          startedAt: new Date('2026-12-01T02:00:00Z'),
          approvedAt: new Date('2026-12-01T03:00:00Z'),
          attemptCount: 1,
          status: QualityInspectionStatus.IN_PROGRESS,
        }),
      ]);

      await service.confirmOqc(
        oqcId,
        confirmBody({
          result: IqcResult.FAIL,
          disposition: OqcDisposition.REWORK,
        }),
        userId,
      );

      expect(mirrorValues()).not.toHaveProperty('approvedBy');
      expect(mirrorValues()).not.toHaveProperty('approvedAt');
    });

    it('clears the approver when the new attempt has no disposition', async () => {
      lockForUpdate.mockResolvedValue([
        lockedRow({
          startedAt: new Date('2026-12-01T02:00:00Z'),
          approvedAt: new Date('2026-12-01T03:00:00Z'),
          attemptCount: 1,
          status: QualityInspectionStatus.IN_PROGRESS,
        }),
      ]);

      await service.confirmOqc(
        oqcId,
        confirmBody({ result: IqcResult.FAIL }),
        userId,
      );

      expect(mirrorValues()).toMatchObject({
        approvedBy: null,
        approvedAt: null,
      });
    });

    it('does not stamp an approver on a PASS', async () => {
      await service.confirmOqc(oqcId, confirmBody(), userId);

      expect(mirrorValues()).toMatchObject({
        approvedBy: null,
        approvedAt: null,
      });
    });
  });
});
