import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { ProductionExecutionController } from './production-execution.controller.js';
import { ProductionExecutionCloseService } from './production-execution.close.service.js';
import { ProductionExecutionService } from './production-execution.service.js';

// `ProductionExecutionService` kéo theo `ProductionJobsService`, `PdfRendererService` và puppeteer
// (chỉ có bản ESM).
vi.mock('./production-execution.service.js', () => ({
  ProductionExecutionService: class {},
}));
vi.mock('./production-execution.close.service.js', () => ({
  ProductionExecutionCloseService: class {},
}));

describe('ProductionExecutionController', () => {
  let controller: ProductionExecutionController;
  let productionExecutionService: Record<string, Mock>;
  const caller = { sub: 'credential-id', userId: 'caller-user-id' } as never;
  const productionJobId = 'production-job-id';
  const operationId = 'operation-id';

  beforeEach(async () => {
    productionExecutionService = {
      getOperations: vi.fn(),
      getJobs: vi.fn(),
      getJob: vi.fn(),
      getJobOperations: vi.fn(),
      getJobOperationReports: vi.fn(),
      createJobOperationReport: vi.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [ProductionExecutionController],
      providers: [
        {
          provide: ProductionExecutionService,
          useValue: productionExecutionService,
        },
        { provide: ProductionExecutionCloseService, useValue: {} },
      ],
    }).compile();
    controller = moduleRef.get(ProductionExecutionController);
  });

  describe('forwarding to the service', () => {
    it('passes the query and the whole caller payload to the operation tiles', async () => {
      const query = { q: 'CUT' } as never;

      await controller.getOperations(query, caller);

      expect(productionExecutionService.getOperations).toHaveBeenCalledWith(
        query,
        caller,
      );
    });

    it('passes the query and the whole caller payload to the job list', async () => {
      const query = { operationId } as never;

      await controller.getJobs(query, caller);

      expect(productionExecutionService.getJobs).toHaveBeenCalledWith(
        query,
        caller,
      );
    });

    it('passes the job id, the operation id of the query and the caller to the job header', async () => {
      await controller.getJob(productionJobId, { operationId }, caller);

      expect(productionExecutionService.getJob).toHaveBeenCalledWith(
        productionJobId,
        operationId,
        caller,
      );
    });

    it('passes the job id, the operation id of the query and the caller to the job operations', async () => {
      await controller.getJobOperations(
        productionJobId,
        { operationId },
        caller,
      );

      expect(productionExecutionService.getJobOperations).toHaveBeenCalledWith(
        productionJobId,
        operationId,
        caller,
      );
    });

    it('passes the job id, the filters and the caller to the report history', async () => {
      const query = { operationId, limit: 10 } as never;

      await controller.getJobOperationReports(productionJobId, query, caller);

      expect(
        productionExecutionService.getJobOperationReports,
      ).toHaveBeenCalledWith(productionJobId, query, caller);
    });

    it('creates a report with the job operation id, the body and the caller', async () => {
      const body = { completedQuantityDelta: 4 } as never;
      productionExecutionService.createJobOperationReport.mockResolvedValue(
        undefined,
      );

      await expect(
        controller.createJobOperationReport('job-operation-id', body, caller),
      ).resolves.toBeUndefined();

      expect(
        productionExecutionService.createJobOperationReport,
      ).toHaveBeenCalledWith('job-operation-id', body, caller);
    });

    it('returns what the service returns for a read', async () => {
      const tiles = [{ operationId }];
      productionExecutionService.getOperations.mockResolvedValue(tiles);

      await expect(controller.getOperations({}, caller)).resolves.toBe(tiles);
    });
  });

  describe('guards', () => {
    it.each([
      ['getOperations', ['production-execution:read']],
      ['getJobs', ['production-execution:read']],
      ['getJob', ['production-execution:read']],
      ['getJobOperations', ['production-execution:read']],
      ['getJobOperationReports', ['production-execution:read']],
      ['createJobOperationReport', ['production-execution:report']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          ProductionExecutionController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getOperations',
      'getJobs',
      'getJob',
      'getJobOperations',
      'getJobOperationReports',
      'createJobOperationReport',
    ] as const)('keeps %s behind a JWT', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          ProductionExecutionController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
