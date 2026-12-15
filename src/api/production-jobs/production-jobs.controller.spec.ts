import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { OperationAccessService } from '../operations/operation-access.service.js';
import { OqcService } from '../oqc/oqc.service.js';
import { ProductionJobPdfService } from './production-job-pdf.service.js';
import { ProductionJobsSummaryService } from './production-jobs-summary.service.js';
import { ProductionJobsController } from './production-jobs.controller.js';
import { ProductionJobsService } from './production-jobs.service.js';

// Các service dưới kéo theo `PdfRendererService` và puppeteer (chỉ có bản ESM).
vi.mock('./production-jobs.service.js', () => ({
  ProductionJobsService: class {},
}));
vi.mock('./production-job-pdf.service.js', () => ({
  ProductionJobPdfService: class {},
}));
vi.mock('./production-jobs-summary.service.js', () => ({
  ProductionJobsSummaryService: class {},
}));
vi.mock('../oqc/oqc.service.js', () => ({ OqcService: class {} }));
vi.mock('../operations/operation-access.service.js', () => ({
  OperationAccessService: class {},
}));

describe('ProductionJobsController', () => {
  let controller: ProductionJobsController;
  let productionJobsService: Record<string, Mock>;
  let summaryService: Record<string, Mock>;
  let pdfService: Record<string, Mock>;
  let oqcService: Record<string, Mock>;
  let operationAccess: { assertCanAccess: Mock };
  const caller = { sub: 'credential-id', userId: 'caller-user-id' } as never;
  const jobId = 'job-id';
  const issueId = 'issue-id';

  beforeEach(async () => {
    productionJobsService = {
      getProductionJobs: vi.fn(),
      getProductionJobStats: vi.fn(),
      exportProductionPlanPdf: vi.fn(),
      getProductionJob: vi.fn(),
      getProductionJobBom: vi.fn(),
      getProductionJobOperations: vi.fn(),
      getProductionJobNotes: vi.fn(),
      getProductionJobLogs: vi.fn(),
      createProductionJobNote: vi.fn(),
      addIssues: vi.fn(),
      updateIssue: vi.fn(),
      removeIssue: vi.fn(),
      reloadSnapshot: vi.fn(),
      startJob: vi.fn(),
      getProductionJobPlanOperations: vi.fn(),
      updateProductionJobOperationsPlan: vi.fn(),
      updateProductionJobOperationDueDate: vi.fn(),
    };
    summaryService = {
      getItemSummary: vi.fn(),
      getLateOperations: vi.fn(),
      getOperationTypeStats: vi.fn(),
    };
    pdfService = { exportProductionJobPdf: vi.fn() };
    oqcService = { createOqcForJob: vi.fn() };
    operationAccess = { assertCanAccess: vi.fn() };

    const moduleRef = await Test.createTestingModule({
      controllers: [ProductionJobsController],
      providers: [
        { provide: ProductionJobsService, useValue: productionJobsService },
        { provide: ProductionJobsSummaryService, useValue: summaryService },
        { provide: ProductionJobPdfService, useValue: pdfService },
        { provide: OqcService, useValue: oqcService },
        { provide: OperationAccessService, useValue: operationAccess },
      ],
    }).compile();
    controller = moduleRef.get(ProductionJobsController);
  });

  describe('forwarding to the services', () => {
    it('passes the query of the list, stats and plan PDF routes unchanged', async () => {
      const query = { q: '26-00011' } as never;

      await controller.getProductionJobs(query);
      await controller.getProductionJobStats(query);
      await controller.exportProductionPlanPdf(query);

      expect(productionJobsService.getProductionJobs).toHaveBeenCalledWith(
        query,
      );
      expect(productionJobsService.getProductionJobStats).toHaveBeenCalledWith(
        query,
      );
      expect(
        productionJobsService.exportProductionPlanPdf,
      ).toHaveBeenCalledWith(query);
    });

    it('sends the summary routes to the summary service', async () => {
      const query = { limit: 5 } as never;

      await controller.getProductionJobItemSummary(query);
      await controller.getLateProductionJobOperations(query);
      await controller.getProductionJobOperationTypeStats(query);

      expect(summaryService.getItemSummary).toHaveBeenCalledWith(query);
      expect(summaryService.getLateOperations).toHaveBeenCalledWith(query);
      expect(summaryService.getOperationTypeStats).toHaveBeenCalledWith(query);
    });

    it('sends the job PDF to the PDF service', async () => {
      await controller.exportProductionJobPdf(jobId);

      expect(pdfService.exportProductionJobPdf).toHaveBeenCalledWith(jobId);
    });

    it('passes the job id of the detail and plan routes', async () => {
      await controller.getProductionJob(jobId);
      await controller.getProductionJobPlanOperations(jobId);
      await controller.reloadSnapshot(jobId);

      expect(productionJobsService.getProductionJob).toHaveBeenCalledWith(
        jobId,
      );
      expect(
        productionJobsService.getProductionJobPlanOperations,
      ).toHaveBeenCalledWith(jobId);
      expect(productionJobsService.reloadSnapshot).toHaveBeenCalledWith(jobId);
    });

    it('passes the job id and query of the BOM, notes and logs routes', async () => {
      const query = { limit: 10 } as never;

      await controller.getProductionJobBom(jobId, query);
      await controller.getProductionJobNotes(jobId, query);
      await controller.getProductionJobLogs(jobId, query);

      expect(productionJobsService.getProductionJobBom).toHaveBeenCalledWith(
        jobId,
        query,
      );
      expect(productionJobsService.getProductionJobNotes).toHaveBeenCalledWith(
        jobId,
        query,
      );
      expect(productionJobsService.getProductionJobLogs).toHaveBeenCalledWith(
        jobId,
        query,
      );
    });

    it('posts a note as the caller user id, not the credential id', async () => {
      const body = { content: 'Chờ vật tư' } as never;

      await controller.createProductionJobNote(jobId, body, caller);

      expect(
        productionJobsService.createProductionJobNote,
      ).toHaveBeenCalledWith(jobId, body, 'caller-user-id');
    });

    it('adds, edits and removes material lines as the caller user id', async () => {
      const addBody = { items: [] } as never;
      const updateBody = { requiredQty: 3 } as never;

      await controller.addIssues(jobId, addBody, caller);
      await controller.updateIssue(jobId, issueId, updateBody, caller);
      await controller.removeIssue(jobId, issueId, caller);

      expect(productionJobsService.addIssues).toHaveBeenCalledWith(
        jobId,
        addBody,
        'caller-user-id',
      );
      expect(productionJobsService.updateIssue).toHaveBeenCalledWith(
        jobId,
        issueId,
        updateBody,
        'caller-user-id',
      );
      expect(productionJobsService.removeIssue).toHaveBeenCalledWith(
        jobId,
        issueId,
        'caller-user-id',
      );
    });

    it('starts a job as the caller user id', async () => {
      await controller.startJob(jobId, caller);

      expect(productionJobsService.startJob).toHaveBeenCalledWith(
        jobId,
        'caller-user-id',
      );
    });

    it('passes the plan body and the due date body to the plan routes', async () => {
      const planBody = { operations: [] } as never;
      const dueDateBody = {
        dueDate: new Date('2026-12-20T00:00:00Z'),
      } as never;

      await controller.updateProductionJobOperationsPlan(jobId, planBody);
      await controller.updateProductionJobOperationDueDate(
        jobId,
        'job-operation-id',
        dueDateBody,
      );

      expect(
        productionJobsService.updateProductionJobOperationsPlan,
      ).toHaveBeenCalledWith(jobId, planBody);
      expect(
        productionJobsService.updateProductionJobOperationDueDate,
      ).toHaveBeenCalledWith(jobId, 'job-operation-id', dueDateBody);
    });

    it('requests the job QC from the OQC service as the caller user id', async () => {
      const body = { quantity: 4 } as never;

      await controller.requestJobQc(jobId, body, caller);

      expect(oqcService.createOqcForJob).toHaveBeenCalledWith(
        jobId,
        body,
        'caller-user-id',
      );
    });
  });

  describe('getProductionJobOperations', () => {
    it('checks the caller can access the operation before reading when one is filtered', async () => {
      const operationId = 'operation-id';

      await controller.getProductionJobOperations(
        jobId,
        { operationId },
        caller,
      );

      expect(operationAccess.assertCanAccess).toHaveBeenCalledWith(
        caller,
        operationId,
      );
      expect(
        operationAccess.assertCanAccess.mock.invocationCallOrder[0],
      ).toBeLessThan(
        productionJobsService.getProductionJobOperations.mock
          .invocationCallOrder[0],
      );
      expect(
        productionJobsService.getProductionJobOperations,
      ).toHaveBeenCalledWith(jobId, operationId);
    });

    it('does not read the job when the caller may not access the operation', async () => {
      operationAccess.assertCanAccess.mockRejectedValue(new Error('forbidden'));

      await expect(
        controller.getProductionJobOperations(
          jobId,
          { operationId: 'operation-id' },
          caller,
        ),
      ).rejects.toThrow('forbidden');
      expect(
        productionJobsService.getProductionJobOperations,
      ).not.toHaveBeenCalled();
    });

    it('skips the access check when no operation is filtered', async () => {
      await controller.getProductionJobOperations(jobId, {}, caller);

      expect(operationAccess.assertCanAccess).not.toHaveBeenCalled();
      expect(
        productionJobsService.getProductionJobOperations,
      ).toHaveBeenCalledWith(jobId, undefined);
    });
  });

  describe('guards', () => {
    it.each([
      ['getProductionJobs', ['production:read']],
      ['getProductionJobStats', ['production:read']],
      ['getProductionJobItemSummary', ['production:read']],
      ['getLateProductionJobOperations', ['production:read']],
      ['getProductionJobOperationTypeStats', ['production:read']],
      ['exportProductionPlanPdf', ['production:read']],
      ['getProductionJob', ['production:read']],
      ['exportProductionJobPdf', ['production:read']],
      ['getProductionJobBom', ['production:read']],
      ['getProductionJobOperations', ['production:read']],
      ['getProductionJobNotes', ['production:read']],
      ['getProductionJobLogs', ['production:read']],
      ['createProductionJobNote', ['production:update']],
      ['addIssues', ['production:update']],
      ['updateIssue', ['production:update']],
      ['removeIssue', ['production:update']],
      ['reloadSnapshot', ['production:update']],
      ['startJob', ['production:update']],
      ['getProductionJobPlanOperations', ['production:read']],
      ['updateProductionJobOperationsPlan', ['production:update']],
      ['updateProductionJobOperationDueDate', ['production:update']],
      ['requestJobQc', ['oqc:create']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          ProductionJobsController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getProductionJobs',
      'getProductionJobStats',
      'getProductionJobItemSummary',
      'getLateProductionJobOperations',
      'getProductionJobOperationTypeStats',
      'exportProductionPlanPdf',
      'getProductionJob',
      'exportProductionJobPdf',
      'getProductionJobBom',
      'getProductionJobOperations',
      'getProductionJobNotes',
      'getProductionJobLogs',
      'createProductionJobNote',
      'addIssues',
      'updateIssue',
      'removeIssue',
      'reloadSnapshot',
      'startJob',
      'getProductionJobPlanOperations',
      'updateProductionJobOperationsPlan',
      'updateProductionJobOperationDueDate',
      'requestJobQc',
    ] as const)('keeps %s behind a JWT', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          ProductionJobsController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
