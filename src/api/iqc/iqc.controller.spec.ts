import '../items/dto/item-ref.res.dto.js';

import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { IqcController } from './iqc.controller.js';
import { IqcService } from './iqc.service.js';
import { IqcSummaryService } from './iqc-summary.service.js';

vi.mock('./iqc.service.js', () => ({ IqcService: class {} }));
vi.mock('./iqc-summary.service.js', () => ({ IqcSummaryService: class {} }));

describe('IqcController', () => {
  let controller: IqcController;
  let iqcService: Record<string, Mock>;
  let iqcSummaryService: Record<string, Mock>;
  const caller = { sub: 'credential-id', userId: 'caller-user-id' } as never;
  const iqcId = 'iqc-id';

  beforeEach(async () => {
    iqcService = {
      getIqcs: vi.fn(),
      getIqcStats: vi.fn(),
      exportIqc: vi.fn(),
      getIqc: vi.fn(),
      createIqc: vi.fn(),
      confirmIqc: vi.fn(),
      updateIqc: vi.fn(),
      deleteIqc: vi.fn(),
    };
    iqcSummaryService = {
      getInspectionRate: vi.fn(),
      getSupplierFailRate: vi.fn(),
      getOpenIqcFailures: vi.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [IqcController],
      providers: [
        { provide: IqcService, useValue: iqcService },
        { provide: IqcSummaryService, useValue: iqcSummaryService },
      ],
    }).compile();
    controller = moduleRef.get(IqcController);
  });

  describe('forwarding to the services', () => {
    it('passes the query to the list and the export', async () => {
      const query = { q: 'IQC-2026' } as never;

      await controller.getIqcs(query);
      await controller.exportIqc(query);

      expect(iqcService.getIqcs).toHaveBeenCalledWith(query);
      expect(iqcService.exportIqc).toHaveBeenCalledWith(query);
    });

    it('calls the stats without arguments', async () => {
      await controller.getIqcStats();

      expect(iqcService.getIqcStats).toHaveBeenCalledWith();
    });

    it('sends the three summary routes to the summary service with their query', async () => {
      const query = { sinceDays: 30 } as never;

      await controller.getIqcInspectionRate(query);
      await controller.getIqcSupplierFailRate(query);
      await controller.getOpenIqcFailures(query);

      expect(iqcSummaryService.getInspectionRate).toHaveBeenCalledWith(query);
      expect(iqcSummaryService.getSupplierFailRate).toHaveBeenCalledWith(query);
      expect(iqcSummaryService.getOpenIqcFailures).toHaveBeenCalledWith(query);
    });

    it('passes the id to the detail and the delete', async () => {
      await controller.getIqc(iqcId);
      await controller.deleteIqc(iqcId);

      expect(iqcService.getIqc).toHaveBeenCalledWith(iqcId);
      expect(iqcService.deleteIqc).toHaveBeenCalledWith(iqcId);
    });

    it('passes the body and the caller user id (not the credential id) when creating', async () => {
      const body = { itemId: 'item-id' } as never;

      await controller.createIqc(body, caller);

      expect(iqcService.createIqc).toHaveBeenCalledWith(body, 'caller-user-id');
    });

    it('passes the id, the body and the caller user id when confirming', async () => {
      const body = { result: 'PASS' } as never;

      await controller.confirmIqc(iqcId, body, caller);

      expect(iqcService.confirmIqc).toHaveBeenCalledWith(
        iqcId,
        body,
        'caller-user-id',
      );
    });

    it('passes only the id and the body when updating', async () => {
      const body = { inspectionDate: new Date() } as never;

      await controller.updateIqc(iqcId, body);

      expect(iqcService.updateIqc).toHaveBeenCalledWith(iqcId, body);
    });
  });

  describe('guards', () => {
    it.each([
      ['getIqcs', ['iqc:read']],
      ['getIqcStats', ['iqc:read']],
      ['getIqcInspectionRate', ['iqc:read']],
      ['getIqcSupplierFailRate', ['iqc:read']],
      ['getOpenIqcFailures', ['iqc:read']],
      ['exportIqc', ['iqc:read']],
      ['getIqc', ['iqc:read']],
      ['createIqc', ['iqc:create']],
      ['confirmIqc', ['iqc:update']],
      ['updateIqc', ['iqc:update']],
      ['deleteIqc', ['iqc:delete']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(PERMISSIONS_KEY, IqcController.prototype[handler]),
      ).toEqual(permissions);
    });

    it.each([
      'getIqcs',
      'getIqcStats',
      'getIqcInspectionRate',
      'getIqcSupplierFailRate',
      'getOpenIqcFailures',
      'exportIqc',
      'getIqc',
      'createIqc',
      'confirmIqc',
      'updateIqc',
      'deleteIqc',
    ] as const)('keeps %s behind a JWT', (handler) => {
      expect(
        Reflect.getMetadata(IS_PUBLIC_KEY, IqcController.prototype[handler]),
      ).toBeUndefined();
    });
  });
});
