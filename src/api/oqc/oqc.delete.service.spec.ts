import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  QualityInspectionStatus,
  qualityInspections,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { FilesService } from '../files/files.service.js';
import { OqcService } from './oqc.service.js';

vi.mock('./oqc.query.js');
vi.mock('../inventory-receipts/production-receipts.write.js');
vi.mock('../iqc/iqc.write.js');
vi.mock('../ncrs/ncrs.query.js');
vi.mock('../ncrs/ncrs.write.js');
vi.mock('../files/files.service.js', () => ({ FilesService: class {} }));

const oqcId = 'oqc-id';

describe('OqcService deleteOqc', () => {
  let service: OqcService;
  let mockDb: {
    query: { qualityInspections: { findFirst: Mock } };
    delete: Mock;
    transaction: Mock;
  };
  let deleteWhere: Mock;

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
    deleteWhere = vi.fn(() => ({
      returning: vi.fn().mockResolvedValue([{ id: oqcId }]),
    }));
    mockDb = {
      query: {
        qualityInspections: {
          findFirst: vi
            .fn()
            .mockResolvedValue({ status: QualityInspectionStatus.DRAFT }),
        },
      },
      delete: vi.fn(() => ({ where: deleteWhere })),
      transaction: vi.fn((callback: (tx: unknown) => unknown) =>
        callback(mockDb),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OqcService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(OqcService);
  });

  it('deletes a DRAFT OQC from quality_inspections', async () => {
    await service.deleteOqc(oqcId);

    expect(mockDb.delete).toHaveBeenCalledTimes(1);
    expect(mockDb.delete).toHaveBeenCalledWith(qualityInspections);
    expect(deleteWhere).toHaveBeenCalledTimes(1);
  });

  it('rejects an unknown OQC with E174 and 404', async () => {
    mockDb.query.qualityInspections.findFirst.mockResolvedValue(undefined);

    await expect(errorOf(service.deleteOqc(oqcId))).resolves.toEqual({
      status: HttpStatus.NOT_FOUND,
      errorCode: ErrorCode.E174,
    });
    expect(mockDb.delete).not.toHaveBeenCalled();
  });

  it.each([
    QualityInspectionStatus.PENDING,
    QualityInspectionStatus.IN_PROGRESS,
    QualityInspectionStatus.COMPLETED,
    QualityInspectionStatus.CANCELLED,
  ])('rejects an OQC in %s with E178 and 409', async (status) => {
    mockDb.query.qualityInspections.findFirst.mockResolvedValue({ status });

    await expect(errorOf(service.deleteOqc(oqcId))).resolves.toEqual({
      status: HttpStatus.CONFLICT,
      errorCode: ErrorCode.E178,
    });
    expect(mockDb.delete).not.toHaveBeenCalled();
  });
});
