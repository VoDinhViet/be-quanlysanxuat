import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import {
  QualityInspectionStatus,
  qualityInspections,
} from '../../database/schemas';
import { AppException } from '../../exceptions/app.exception';
import { FilesService } from '../files/files.service';
import { OqcService } from './oqc.service';

jest.mock('./oqc.query');
jest.mock('../inventory-receipts/inventory-receipts.write');
jest.mock('../iqc/iqc.write');
jest.mock('../ncrs/ncrs.query');
jest.mock('../ncrs/ncrs.write');
jest.mock('../files/files.service', () => ({ FilesService: class {} }));

const oqcId = 'oqc-id';

describe('OqcService deleteOqc', () => {
  let service: OqcService;
  let mockDb: {
    query: { qualityInspections: { findFirst: jest.Mock } };
    delete: jest.Mock;
  };
  let deleteWhere: jest.Mock;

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
    deleteWhere = jest.fn().mockResolvedValue(undefined);
    mockDb = {
      query: {
        qualityInspections: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ status: QualityInspectionStatus.DRAFT }),
        },
      },
      delete: jest.fn(() => ({ where: deleteWhere })),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OqcService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles: jest.fn() } },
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
