import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { vi, type Mock } from 'vitest';

import {
  IqcResult,
  OqcDisposition,
  QualityInspectionStatus,
} from '../../database/schemas/index.js';
import { FilesService } from '../files/files.service.js';
import { createProductionReceiptForJob } from '../inventory-receipts/production-receipts.write.js';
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

describe('OqcService confirmOqc effects on other domains', () => {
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

  describe('effects when the OQC is COMPLETED', () => {
    it('receives the passed quantity into stock, then closes the job, then closes the NCR', async () => {
      await service.confirmOqc(oqcId, confirmBody(), userId);

      expect(getReceivableOqcQuantitiesByJobId).toHaveBeenCalledWith(tx, jobId);
      expect(createProductionReceiptForJob).toHaveBeenCalledWith(
        tx,
        jobId,
        userId,
        { okQty: 8, ngQty: 0 },
      );
      expect(syncJobStatus).toHaveBeenCalledWith(tx, jobId, userId);
      expect(closeNcrAfterOqc).toHaveBeenCalledWith(tx, oqcId, userId);
      expect(callOrder).toEqual(['receipt', 'closeJob', 'closeNcr']);
      expect(createNcrFromOqc).not.toHaveBeenCalled();
    });

    it.each([OqcDisposition.ACCEPT, OqcDisposition.SCRAP])(
      'also receives and closes after a FAIL with %s',
      async (disposition) => {
        await service.confirmOqc(
          oqcId,
          confirmBody({
            result: IqcResult.FAIL,
            disposition,
            ...(disposition === OqcDisposition.ACCEPT && {
              okQty: 8,
              ngQty: 2,
            }),
          }),
          userId,
        );

        expect(createProductionReceiptForJob).toHaveBeenCalledTimes(1);
        expect(syncJobStatus).toHaveBeenCalledTimes(1);
        expect(closeNcrAfterOqc).toHaveBeenCalledTimes(1);
      },
    );

    it('skips the job receipt for an OQC without a job but still closes the NCR', async () => {
      lockForUpdate.mockResolvedValue([lockedRow({ productionJobId: null })]);

      await service.confirmOqc(oqcId, confirmBody(), userId);

      expect(getReceivableOqcQuantitiesByJobId).not.toHaveBeenCalled();
      expect(createProductionReceiptForJob).not.toHaveBeenCalled();
      expect(syncJobStatus).not.toHaveBeenCalled();
      expect(closeNcrAfterOqc).toHaveBeenCalledWith(tx, oqcId, userId);
    });

    it('uses the job id of the locked row for the receipt', async () => {
      lockForUpdate.mockResolvedValue([
        lockedRow({ productionJobId: 'other-job-id' }),
      ]);

      await service.confirmOqc(oqcId, confirmBody(), userId);

      expect(createProductionReceiptForJob).toHaveBeenCalledWith(
        tx,
        'other-job-id',
        userId,
        { okQty: 8, ngQty: 0 },
      );
    });
  });

  describe('effects when the OQC is not COMPLETED', () => {
    it.each([
      [{ result: IqcResult.FAIL }],
      [{ result: IqcResult.FAIL, disposition: OqcDisposition.REWORK }],
    ])('leaves the stock, the job and the NCR alone (%j)', async (extra) => {
      await service.confirmOqc(oqcId, confirmBody(extra), userId);

      expect(tx.insert).toHaveBeenCalledTimes(1);
      expectNoDownstreamEffect();
    });
  });

  describe('NCR for the NG part of a sort', () => {
    const sortBody = (okQty: number, ngQty: number) =>
      confirmBody({
        result: IqcResult.FAIL,
        disposition: OqcDisposition.SORT,
        dispositionNote: 'Sàng lọc',
        okQty,
        ngQty,
      });

    it('opens an NCR for the NG quantity after closing the NCR of a re-inspection', async () => {
      await service.confirmOqc(oqcId, sortBody(7, 3), userId);

      expect(createNcrFromOqc).toHaveBeenCalledWith(tx, {
        qualityInspectionId: oqcId,
        productionJobId: jobId,
        ngQty: 3,
        defectDescription: 'Sàng lọc',
        userId,
      });
      expect(callOrder).toEqual([
        'receipt',
        'closeJob',
        'closeNcr',
        'createNcr',
      ]);
    });

    it('receives only the passed part of a sort that has NG units', async () => {
      await service.confirmOqc(oqcId, sortBody(7, 3), userId);

      expect(createProductionReceiptForJob).toHaveBeenCalledWith(
        tx,
        jobId,
        userId,
        { okQty: 8, ngQty: 0 },
      );
    });

    it('opens no NCR when the whole lot passes the sort', async () => {
      await service.confirmOqc(oqcId, sortBody(10, 0), userId);

      expect(createNcrFromOqc).not.toHaveBeenCalled();
    });

    it('opens no NCR for an OQC without a job', async () => {
      lockForUpdate.mockResolvedValue([lockedRow({ productionJobId: null })]);

      await service.confirmOqc(oqcId, sortBody(7, 3), userId);

      expect(createNcrFromOqc).not.toHaveBeenCalled();
    });

    it('passes an undefined defect note as null', async () => {
      await service.confirmOqc(
        oqcId,
        confirmBody({
          result: IqcResult.FAIL,
          disposition: OqcDisposition.SORT,
          okQty: 7,
          ngQty: 3,
        }),
        userId,
      );

      expect(createNcrFromOqc).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ defectDescription: null }),
      );
    });

    it('opens no NCR for the other FAIL dispositions', async () => {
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

      expect(createNcrFromOqc).not.toHaveBeenCalled();
    });
  });
});
