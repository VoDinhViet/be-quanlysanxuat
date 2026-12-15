// Nạp `ItemRefResDto` trước để tránh vòng import giữa các DTO của item.
import '../items/dto/item-ref.res.dto.js';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { NcrsController } from './ncrs.controller.js';
import { NcrsService } from './ncrs.service.js';

// `NcrsService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('./ncrs.service.js', () => ({ NcrsService: class {} }));

describe('NcrsController', () => {
  let controller: NcrsController;
  let ncrsService: Record<string, Mock>;
  const caller = { userId: 'caller-user-id', sub: 'credential-id' } as never;
  const ncrId = 'ncr-id';

  beforeEach(async () => {
    ncrsService = {
      getNcrs: vi.fn(),
      createNcr: vi.fn(),
      getNcr: vi.fn(),
      getNcrOperations: vi.fn(),
      updateNcr: vi.fn(),
      submitNcr: vi.fn(),
      approveNcr: vi.fn(),
      rejectNcr: vi.fn(),
      closeNcr: vi.fn(),
      createProductionOrder: vi.fn(),
      completeWithoutProductionOrder: vi.fn(),
      requestOqc: vi.fn(),
      saveCostLines: vi.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [NcrsController],
      providers: [{ provide: NcrsService, useValue: ncrsService }],
    }).compile();
    controller = moduleRef.get(NcrsController);
  });

  describe('forwarding to the service', () => {
    it('sends the list query as is', async () => {
      const query = { limit: 10 } as never;

      await controller.getNcrs(query);

      expect(ncrsService.getNcrs).toHaveBeenCalledWith(query);
    });

    it('sends the NCR id alone to the detail and operations reads', async () => {
      await controller.getNcr(ncrId);
      await controller.getNcrOperations(ncrId);

      expect(ncrsService.getNcr).toHaveBeenCalledWith(ncrId);
      expect(ncrsService.getNcrOperations).toHaveBeenCalledWith(ncrId);
    });

    it('sends the body and users.id (not the credential id) when creating', async () => {
      const body = { type: 'INTERNAL' } as never;

      await controller.createNcr(body, caller);

      expect(ncrsService.createNcr).toHaveBeenCalledWith(
        body,
        'caller-user-id',
      );
    });

    it('sends id, body and users.id when updating', async () => {
      const body = { rootCause: 'x' } as never;

      await controller.updateNcr(ncrId, body, caller);

      expect(ncrsService.updateNcr).toHaveBeenCalledWith(
        ncrId,
        body,
        'caller-user-id',
      );
    });

    it('sends id and users.id on submit, approve, close and skip', async () => {
      await controller.submitNcr(ncrId, caller);
      await controller.approveNcr(ncrId, caller);
      await controller.closeNcr(ncrId, caller);
      await controller.completeWithoutProductionOrder(ncrId, caller);

      expect(ncrsService.submitNcr).toHaveBeenCalledWith(
        ncrId,
        'caller-user-id',
      );
      expect(ncrsService.approveNcr).toHaveBeenCalledWith(
        ncrId,
        'caller-user-id',
      );
      expect(ncrsService.closeNcr).toHaveBeenCalledWith(
        ncrId,
        'caller-user-id',
      );
      expect(ncrsService.completeWithoutProductionOrder).toHaveBeenCalledWith(
        ncrId,
        'caller-user-id',
      );
    });

    it('sends id, reason and users.id on reject', async () => {
      const body = { reason: 'Thiếu nguyên nhân' } as never;

      await controller.rejectNcr(ncrId, body, caller);

      expect(ncrsService.rejectNcr).toHaveBeenCalledWith(
        ncrId,
        body,
        'caller-user-id',
      );
    });

    it('sends id, action and users.id when creating the production order', async () => {
      const body = { action: 'REWORK' } as never;

      await controller.createProductionOrder(ncrId, body, caller);

      expect(ncrsService.createProductionOrder).toHaveBeenCalledWith(
        ncrId,
        body,
        'caller-user-id',
      );
    });

    it('sends id, quantity and users.id when requesting the re-OQC', async () => {
      const body = { quantity: 3 } as never;

      await controller.requestOqc(ncrId, body, caller);

      expect(ncrsService.requestOqc).toHaveBeenCalledWith(
        ncrId,
        body,
        'caller-user-id',
      );
    });

    it('sends only id and lines when saving cost lines', async () => {
      const body = { lines: [] } as never;

      await controller.saveCostLines(ncrId, body);

      expect(ncrsService.saveCostLines).toHaveBeenCalledWith(ncrId, body);
    });
  });

  describe('permissions', () => {
    it.each([
      ['getNcrs', ['ncr:read']],
      ['createNcr', ['ncr:create']],
      ['getNcr', ['ncr:read']],
      ['getNcrOperations', ['ncr:read']],
      ['updateNcr', ['ncr:update']],
      ['submitNcr', ['ncr:update']],
      ['approveNcr', ['ncr:approve']],
      ['rejectNcr', ['ncr:approve']],
      ['closeNcr', ['ncr:update']],
      ['createProductionOrder', ['ncr:update']],
      ['completeWithoutProductionOrder', ['ncr:update']],
      ['requestOqc', ['ncr:update', 'oqc:create']],
      ['saveCostLines', ['ncr:update']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(PERMISSIONS_KEY, NcrsController.prototype[handler]),
      ).toEqual(permissions);
    });

    it.each([
      'getNcrs',
      'createNcr',
      'getNcr',
      'getNcrOperations',
      'updateNcr',
      'submitNcr',
      'approveNcr',
      'rejectNcr',
      'closeNcr',
      'createProductionOrder',
      'completeWithoutProductionOrder',
      'requestOqc',
      'saveCostLines',
    ] as const)('keeps %s behind login (not @Public)', (handler) => {
      expect(
        Reflect.getMetadata(IS_PUBLIC_KEY, NcrsController.prototype[handler]),
      ).toBeUndefined();
    });
  });
});
