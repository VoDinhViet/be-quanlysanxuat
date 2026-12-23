import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  ProductionJobStatus,
  QualityInspectionStatus,
  QualityInspectionType,
  qualityInspections,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { FilesService } from '../files/files.service.js';
import { OqcService } from './oqc.service.js';
import {
  generateOqcCode,
  getInspectedQuantityByBomItemId,
  getInspectedQuantityByOperationId,
  getJobFinalOperation,
} from './oqc.query.js';

vi.mock('./oqc.query.js');
vi.mock('../inventory-receipts/inventory-receipts.write.js');
vi.mock('../iqc/iqc.write.js');
vi.mock('../ncrs/ncrs.query.js');
vi.mock('../ncrs/ncrs.write.js');
vi.mock('../files/files.service.js', () => ({ FilesService: class {} }));

const jobId = 'job-id';
const userId = 'user-id';
const operationId = 'operation-id';
const bomItemId = 'bom-item-id';
const itemId = 'finished-good-id';
const oqcCode = 'OQC-2026-00001';

const finalOperation = (overrides: Record<string, unknown> = {}) => ({
  jobStatus: ProductionJobStatus.IN_PROGRESS,
  operationId,
  completedQuantity: 100,
  manualClosedAt: null,
  bomItemId,
  itemId,
  plannedQuantity: 100,
  ...overrides,
});

describe('OqcService createOqcForJob', () => {
  let service: OqcService;
  let mockDb: { transaction: Mock };
  let tx: { insert: Mock; select: Mock };
  let insertValues: Mock;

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
  const expectNothingWritten = () => {
    expect(tx.insert).not.toHaveBeenCalled();
  };

  beforeEach(async () => {
    insertValues = vi.fn().mockResolvedValue(undefined);
    tx = {
      insert: vi.fn(() => ({ values: insertValues })),
      select: vi.fn(() => ({
        from: () => ({ where: () => ({ for: () => Promise.resolve([]) }) }),
      })),
    };
    mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    vi.mocked(getJobFinalOperation).mockResolvedValue(finalOperation());
    vi.mocked(getInspectedQuantityByBomItemId).mockResolvedValue(0);
    vi.mocked(getInspectedQuantityByOperationId).mockResolvedValue(0);
    vi.mocked(generateOqcCode).mockResolvedValue(oqcCode);

    const moduleRef = await Test.createTestingModule({
      providers: [
        OqcService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(OqcService);
  });

  afterEach(() => vi.resetAllMocks());

  describe('job and operation checks', () => {
    it('rejects an unknown job with E082 and 404', async () => {
      vi.mocked(getJobFinalOperation).mockResolvedValue(undefined as never);

      await expect(
        errorOf(service.createOqcForJob(jobId, {}, userId)),
      ).resolves.toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E082,
      });
      expect(getInspectedQuantityByOperationId).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    it('looks the final operation up by the job id', async () => {
      await service.createOqcForJob(jobId, {}, userId);

      expect(getJobFinalOperation).toHaveBeenCalledWith(tx, jobId);
    });

    it.each([
      ProductionJobStatus.PENDING,
      ProductionJobStatus.WAITING_DELIVERY,
      ProductionJobStatus.COMPLETED,
    ])('rejects a job in %s with E175 and 409', async (jobStatus) => {
      vi.mocked(getJobFinalOperation).mockResolvedValue(
        finalOperation({ jobStatus }),
      );

      await expect(
        errorOf(service.createOqcForJob(jobId, {}, userId)),
      ).resolves.toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E175,
      });
      expectNothingWritten();
    });

    it.each([ProductionJobStatus.IN_PROGRESS, ProductionJobStatus.WAITING_QC])(
      'accepts a job in %s',
      async (jobStatus) => {
        vi.mocked(getJobFinalOperation).mockResolvedValue(
          finalOperation({ jobStatus }),
        );

        await service.createOqcForJob(jobId, {}, userId);

        expect(insertValues).toHaveBeenCalledTimes(1);
      },
    );

    it('rejects a job without a usable final operation with E213 and 400', async () => {
      vi.mocked(getJobFinalOperation).mockResolvedValue(
        finalOperation({ operationId: null }),
      );

      await expect(
        errorOf(service.createOqcForJob(jobId, {}, userId)),
      ).resolves.toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E213,
      });
      expect(getInspectedQuantityByOperationId).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    it('rejects a final node without an item with E199 and 409', async () => {
      vi.mocked(getJobFinalOperation).mockResolvedValue(
        finalOperation({ itemId: null }),
      );

      await expect(
        errorOf(service.createOqcForJob(jobId, {}, userId)),
      ).resolves.toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E199,
      });
      expectNothingWritten();
    });

    it('checks the job status before the operation, and the operation before the item', async () => {
      vi.mocked(getJobFinalOperation).mockResolvedValue(
        finalOperation({
          jobStatus: ProductionJobStatus.COMPLETED,
          operationId: null,
          itemId: null,
        }),
      );
      await expect(
        errorOf(service.createOqcForJob(jobId, {}, userId)),
      ).resolves.toMatchObject({ errorCode: ErrorCode.E175 });

      vi.mocked(getJobFinalOperation).mockResolvedValue(
        finalOperation({ operationId: null, itemId: null }),
      );
      await expect(
        errorOf(service.createOqcForJob(jobId, {}, userId)),
      ).resolves.toMatchObject({ errorCode: ErrorCode.E213 });
    });
  });

  describe('lot quantity', () => {
    it('asks for every uninspected unit when the request has no quantity', async () => {
      vi.mocked(getInspectedQuantityByOperationId).mockResolvedValue(30);

      await service.createOqcForJob(jobId, {}, userId);

      expect(insertValues).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: 70 }),
      );
    });

    it('reads the inspected quantity per operation and per BOM node', async () => {
      await service.createOqcForJob(jobId, { quantity: 10 }, userId);

      expect(getInspectedQuantityByOperationId).toHaveBeenCalledWith(
        tx,
        operationId,
      );
      expect(getInspectedQuantityByBomItemId).toHaveBeenCalledWith(
        tx,
        bomItemId,
      );
    });

    it('accepts a partial lot', async () => {
      await service.createOqcForJob(jobId, { quantity: 40 }, userId);

      expect(insertValues).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: 40 }),
      );
    });

    it('accepts a lot exactly equal to the requestable quantity', async () => {
      vi.mocked(getInspectedQuantityByOperationId).mockResolvedValue(60);

      await service.createOqcForJob(jobId, { quantity: 40 }, userId);

      expect(insertValues).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: 40 }),
      );
    });

    it('rejects a lot above the requestable quantity with E198 and 400', async () => {
      vi.mocked(getInspectedQuantityByOperationId).mockResolvedValue(60);

      await expect(
        errorOf(service.createOqcForJob(jobId, { quantity: 41 }, userId)),
      ).resolves.toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E198,
      });
      expectNothingWritten();
    });

    it('rejects a request when every completed unit is already inspected', async () => {
      vi.mocked(getInspectedQuantityByOperationId).mockResolvedValue(100);

      await expect(
        errorOf(service.createOqcForJob(jobId, {}, userId)),
      ).resolves.toMatchObject({ errorCode: ErrorCode.E198 });
      expectNothingWritten();
    });

    it('rejects a request when the operation has completed nothing', async () => {
      vi.mocked(getJobFinalOperation).mockResolvedValue(
        finalOperation({ completedQuantity: 0 }),
      );

      await expect(
        errorOf(service.createOqcForJob(jobId, {}, userId)),
      ).resolves.toMatchObject({ errorCode: ErrorCode.E198 });
    });

    it.each([0, -5])('rejects a lot of %d with E198', async (quantity) => {
      await expect(
        errorOf(service.createOqcForJob(jobId, { quantity }, userId)),
      ).resolves.toMatchObject({ errorCode: ErrorCode.E198 });
      expectNothingWritten();
    });
  });

  describe('planned quantity of the BOM node', () => {
    it('rejects a lot that pushes the node total over the plan with E176 and 400', async () => {
      vi.mocked(getJobFinalOperation).mockResolvedValue(
        finalOperation({ completedQuantity: 100, plannedQuantity: 50 }),
      );
      vi.mocked(getInspectedQuantityByBomItemId).mockResolvedValue(30);

      await expect(
        errorOf(service.createOqcForJob(jobId, { quantity: 21 }, userId)),
      ).resolves.toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E176,
      });
      expectNothingWritten();
    });

    it('accepts a lot that brings the node total exactly to the plan', async () => {
      vi.mocked(getJobFinalOperation).mockResolvedValue(
        finalOperation({ completedQuantity: 100, plannedQuantity: 50 }),
      );
      vi.mocked(getInspectedQuantityByBomItemId).mockResolvedValue(30);

      await service.createOqcForJob(jobId, { quantity: 20 }, userId);

      expect(insertValues).toHaveBeenCalledTimes(1);
    });

    it('checks the operation quantity (E198) before the node plan (E176)', async () => {
      vi.mocked(getJobFinalOperation).mockResolvedValue(
        finalOperation({ completedQuantity: 10, plannedQuantity: 5 }),
      );

      await expect(
        errorOf(service.createOqcForJob(jobId, { quantity: 20 }, userId)),
      ).resolves.toMatchObject({ errorCode: ErrorCode.E198 });
    });
  });

  describe('writing the request', () => {
    it('inserts one DRAFT OQC row on the final operation of the job', async () => {
      await service.createOqcForJob(jobId, { quantity: 25 }, userId);

      expect(tx.insert).toHaveBeenCalledTimes(1);
      expect(tx.insert).toHaveBeenCalledWith(qualityInspections);
      expect(insertValues).toHaveBeenCalledWith({
        quantity: 25,
        requestedAt: expect.any(Date) as Date,
        inspectionNo: oqcCode,
        inspectionType: QualityInspectionType.OQC,
        productionJobOperationId: operationId,
        productionJobId: jobId,
        itemId,
        status: QualityInspectionStatus.DRAFT,
        createdBy: userId,
      });
    });

    it('numbers the code inside the transaction with the same date as the request', async () => {
      await service.createOqcForJob(jobId, { quantity: 25 }, userId);

      const [codeTx, codeDate] = vi.mocked(generateOqcCode).mock
        .calls[0] as unknown[];
      const [insertedValues] = insertValues.mock.calls[0] as [
        { requestedAt: Date },
      ];
      expect(codeTx).toBe(tx);
      expect(codeDate).toBe(insertedValues.requestedAt);
    });

    it('does not insert when the code cannot be generated', async () => {
      vi.mocked(generateOqcCode).mockRejectedValue(new Error('sequence'));

      await expect(
        service.createOqcForJob(jobId, { quantity: 25 }, userId),
      ).rejects.toThrow('sequence');
      expect(tx.insert).not.toHaveBeenCalled();
    });
  });
});
