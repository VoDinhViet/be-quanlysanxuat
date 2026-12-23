import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  QualityInspectionOriginType,
  QualityInspectionStatus,
  qualityInspections,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { syncReceiptIqcStatus } from '../inventory-receipts/inventory-receipts.write.js';
import { SupplierReturnsService } from '../supplier-returns/supplier-returns.service.js';
import { IqcService } from './iqc.service.js';

vi.mock('../supplier-returns/supplier-returns.service.js', () => ({
  SupplierReturnsService: class {},
}));
vi.mock('../files/files.service.js', () => ({ FilesService: class {} }));
vi.mock('../inventory-receipts/inventory-receipts.write.js', () => ({
  syncReceiptIqcStatus: vi.fn(),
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

describe('IqcService deleteIqc and updateIqc', () => {
  let service: IqcService;
  let mockDb: {
    query: { qualityInspections: { findFirst: Mock } };
    update: Mock;
    transaction: Mock;
  };
  let tx: { delete: Mock };
  let setValues: Mock;
  let callOrder: string[];

  const iqcId = 'iqc-id';

  beforeEach(async () => {
    vi.clearAllMocks();
    callOrder = [];
    setValues = vi.fn((): unknown => chainable(undefined));
    tx = {
      delete: vi.fn(() => {
        callOrder.push('delete case row');
        return chainable([{ id: iqcId }]) as unknown;
      }),
    };
    mockDb = {
      query: { qualityInspections: { findFirst: vi.fn() } },
      update: vi.fn(() => ({ set: setValues })),
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    vi.mocked(syncReceiptIqcStatus).mockImplementation(() => {
      callOrder.push('sync receipt');
      return Promise.resolve();
    });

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

  describe('deleteIqc', () => {
    const draftInspection = {
      status: QualityInspectionStatus.DRAFT,
      originType: QualityInspectionOriginType.INVENTORY_RECEIPT,
      originId: 'receipt-id',
    };

    it('rejects an unknown IQC with 404 E138', async () => {
      mockDb.query.qualityInspections.findFirst.mockResolvedValue(undefined);

      expect(await errorOf(service.deleteIqc(iqcId))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E138,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each([
      QualityInspectionStatus.PENDING,
      QualityInspectionStatus.IN_PROGRESS,
      QualityInspectionStatus.COMPLETED,
      QualityInspectionStatus.CANCELLED,
    ])(
      'rejects deleting a %s IQC with 409 E206 and deletes nothing',
      async (status) => {
        mockDb.query.qualityInspections.findFirst.mockResolvedValue({
          ...draftInspection,
          status,
        });

        expect(await errorOf(service.deleteIqc(iqcId))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E206,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
        expect(tx.delete).not.toHaveBeenCalled();
        expect(syncReceiptIqcStatus).not.toHaveBeenCalled();
      },
    );

    it('deletes a manual DRAFT IQC, then re-syncs from its origin', async () => {
      const manualInspection = {
        ...draftInspection,
        originType: QualityInspectionOriginType.MANUAL,
        originId: null,
      };
      mockDb.query.qualityInspections.findFirst.mockResolvedValue(
        manualInspection,
      );

      await service.deleteIqc(iqcId);

      expect(tx.delete).toHaveBeenCalledWith(qualityInspections);
      expect(syncReceiptIqcStatus).toHaveBeenCalledWith(tx, manualInspection);
      expect(callOrder).toEqual(['delete case row', 'sync receipt']);
    });
  });

  describe('updateIqc', () => {
    const newDate = new Date('2026-03-12T04:00:00.000Z');

    it('rejects an unknown IQC with 404 E138', async () => {
      mockDb.query.qualityInspections.findFirst.mockResolvedValue(undefined);

      expect(
        await errorOf(service.updateIqc(iqcId, { inspectionDate: newDate })),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E138 });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('rejects a cancelled IQC with 409 E288', async () => {
      mockDb.query.qualityInspections.findFirst.mockResolvedValue({
        id: iqcId,
        status: QualityInspectionStatus.CANCELLED,
      });

      expect(
        await errorOf(service.updateIqc(iqcId, { inspectionDate: newDate })),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E288 });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('rejects an IQC that was never confirmed with 409 E144', async () => {
      mockDb.query.qualityInspections.findFirst.mockResolvedValue({
        id: iqcId,
        status: QualityInspectionStatus.DRAFT,
      });

      expect(
        await errorOf(service.updateIqc(iqcId, { inspectionDate: newDate })),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E144 });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it.each([
      QualityInspectionStatus.PENDING,
      QualityInspectionStatus.IN_PROGRESS,
      QualityInspectionStatus.COMPLETED,
    ])('changes only the inspection date of a %s IQC', async (status) => {
      mockDb.query.qualityInspections.findFirst.mockResolvedValue({
        id: iqcId,
        status,
      });

      await service.updateIqc(iqcId, { inspectionDate: newDate });

      expect(mockDb.update).toHaveBeenCalledWith(qualityInspections);
      expect(setValues).toHaveBeenCalledWith({ requestedAt: newDate });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('writes nothing when the body has no inspection date', async () => {
      mockDb.query.qualityInspections.findFirst.mockResolvedValue({
        id: iqcId,
        status: QualityInspectionStatus.COMPLETED,
      });

      await service.updateIqc(iqcId, {});

      expect(mockDb.update).not.toHaveBeenCalled();
    });
  });
});
