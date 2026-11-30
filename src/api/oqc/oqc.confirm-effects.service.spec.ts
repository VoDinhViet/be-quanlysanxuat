import { Test } from '@nestjs/testing';

import { DRIZZLE } from '../../database/database.module';
import {
  IqcResult,
  OqcDisposition,
  QualityInspectionStatus,
} from '../../database/schemas';
import { FilesService } from '../files/files.service';
import { createProductionReceiptForJob } from '../inventory-receipts/inventory-receipts.write';
import { closeNcrAfterOqc, createNcrFromOqc } from '../ncrs/ncrs.write';
import { ConfirmOqcReqDto } from './dto/confirm-oqc.req.dto';
import { OqcService } from './oqc.service';
import { closeJobIfQcCovered, getPassedOqcQuantityByJobId } from './oqc.query';

jest.mock('./oqc.query');
jest.mock('../inventory-receipts/inventory-receipts.write');
jest.mock('../iqc/iqc.write');
jest.mock('../ncrs/ncrs.query');
jest.mock('../ncrs/ncrs.write');
jest.mock('../files/files.service', () => ({ FilesService: class {} }));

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

const confirmBody = (overrides: Partial<ConfirmOqcReqDto> = {}) => ({
  result: IqcResult.PASS,
  ...overrides,
});

describe('OqcService confirmOqc effects on other domains', () => {
  let service: OqcService;
  let mockDb: {
    query: { qualityInspections: { findFirst: jest.Mock } };
    transaction: jest.Mock;
  };
  let tx: { select: jest.Mock; insert: jest.Mock; update: jest.Mock };
  let lockForUpdate: jest.Mock;
  let insertValues: jest.Mock;
  let setValues: jest.Mock;
  let linkFiles: jest.Mock;
  let callOrder: string[];

  const expectNoDownstreamEffect = () => {
    expect(createProductionReceiptForJob).not.toHaveBeenCalled();
    expect(closeJobIfQcCovered).not.toHaveBeenCalled();
    expect(closeNcrAfterOqc).not.toHaveBeenCalled();
    expect(createNcrFromOqc).not.toHaveBeenCalled();
  };

  beforeEach(async () => {
    callOrder = [];
    lockForUpdate = jest.fn().mockResolvedValue([lockedRow()]);
    insertValues = jest.fn(() => ({
      returning: jest.fn().mockResolvedValue([{ id: attemptId }]),
    }));
    setValues = jest.fn(() => ({
      where: jest.fn().mockResolvedValue(undefined),
    }));
    tx = {
      select: jest.fn(() => ({
        from: () => ({ where: () => ({ for: lockForUpdate }) }),
      })),
      insert: jest.fn(() => ({ values: insertValues })),
      update: jest.fn(() => ({ set: setValues })),
    };
    linkFiles = jest.fn().mockResolvedValue(undefined);
    mockDb = {
      query: {
        qualityInspections: {
          findFirst: jest.fn().mockResolvedValue({
            quantity: lotQuantity,
            requestedAt,
            status: QualityInspectionStatus.DRAFT,
          }),
        },
      },
      transaction: jest.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    jest.mocked(getPassedOqcQuantityByJobId).mockResolvedValue(8);
    jest.mocked(createProductionReceiptForJob).mockImplementation(() => {
      callOrder.push('receipt');
      return Promise.resolve();
    });
    jest.mocked(closeJobIfQcCovered).mockImplementation(() => {
      callOrder.push('closeJob');
      return Promise.resolve();
    });
    jest.mocked(closeNcrAfterOqc).mockImplementation(() => {
      callOrder.push('closeNcr');
      return Promise.resolve();
    });
    jest.mocked(createNcrFromOqc).mockImplementation(() => {
      callOrder.push('createNcr');
      return Promise.resolve();
    });

    const moduleRef = await Test.createTestingModule({
      providers: [
        OqcService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles } },
      ],
    }).compile();
    service = moduleRef.get(OqcService);
  });

  afterEach(() => jest.resetAllMocks());

  describe('effects when the OQC is COMPLETED', () => {
    it('receives the passed quantity into stock, then closes the job, then closes the NCR', async () => {
      await service.confirmOqc(oqcId, confirmBody(), userId);

      expect(getPassedOqcQuantityByJobId).toHaveBeenCalledWith(tx, jobId);
      expect(createProductionReceiptForJob).toHaveBeenCalledWith(
        tx,
        jobId,
        userId,
        8,
      );
      expect(closeJobIfQcCovered).toHaveBeenCalledWith(tx, jobId, userId);
      expect(closeNcrAfterOqc).toHaveBeenCalledWith(tx, oqcId, userId);
      expect(callOrder).toEqual(['receipt', 'closeJob', 'closeNcr']);
      expect(createNcrFromOqc).not.toHaveBeenCalled();
    });

    it.each([OqcDisposition.ACCEPT, OqcDisposition.SCRAP])(
      'also receives and closes after a FAIL with %s',
      async (disposition) => {
        await service.confirmOqc(
          oqcId,
          confirmBody({ result: IqcResult.FAIL, disposition }),
          userId,
        );

        expect(createProductionReceiptForJob).toHaveBeenCalledTimes(1);
        expect(closeJobIfQcCovered).toHaveBeenCalledTimes(1);
        expect(closeNcrAfterOqc).toHaveBeenCalledTimes(1);
      },
    );

    it('skips the job receipt for an OQC without a job but still closes the NCR', async () => {
      lockForUpdate.mockResolvedValue([lockedRow({ productionJobId: null })]);

      await service.confirmOqc(oqcId, confirmBody(), userId);

      expect(getPassedOqcQuantityByJobId).not.toHaveBeenCalled();
      expect(createProductionReceiptForJob).not.toHaveBeenCalled();
      expect(closeJobIfQcCovered).not.toHaveBeenCalled();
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
        8,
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
    const sortBody = (sortOkQty: number, sortNgQty: number) =>
      confirmBody({
        result: IqcResult.FAIL,
        disposition: OqcDisposition.SORT,
        dispositionNote: 'Sàng lọc',
        sortOkQty,
        sortNgQty,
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
        8,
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
          sortOkQty: 7,
          sortNgQty: 3,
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
        }),
        userId,
      );

      expect(createNcrFromOqc).not.toHaveBeenCalled();
    });
  });
});
