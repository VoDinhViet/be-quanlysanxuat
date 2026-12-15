import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PurchaseNotesService } from '../purchase-notes/purchase-notes.service.js';
import { PurchaseQuotationsController } from './purchase-quotations.controller.js';
import { PurchaseQuotationsService } from './purchase-quotations.service.js';
import { PurchaseQuotationsSummaryService } from './purchase-quotations-summary.service.js';

// `PurchaseOrdersService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../purchase-orders/purchase-orders.service.js', () => ({
  PurchaseOrdersService: class {},
}));

describe('PurchaseQuotationsController', () => {
  let controller: PurchaseQuotationsController;
  let quotationsService: Record<string, Mock>;
  let notesService: { getChainNotesFromQuotation: Mock };
  let summaryService: { getStatusStats: Mock };
  const caller = { userId: 'caller-user-id' } as never;
  const quotationId = 'quotation-id';

  beforeEach(async () => {
    quotationsService = {
      getQuotations: vi.fn(),
      getLastPurchases: vi.fn(),
      getQuotation: vi.fn(),
      getQuotationComparison: vi.fn(),
      createQuotation: vi.fn(),
      updateQuotation: vi.fn(),
      deleteQuotation: vi.fn(),
      sendQuotation: vi.fn(),
      approveQuotation: vi.fn(),
      rejectQuotation: vi.fn(),
      cancelQuotation: vi.fn(),
    };
    notesService = { getChainNotesFromQuotation: vi.fn() };
    summaryService = { getStatusStats: vi.fn() };

    const moduleRef = await Test.createTestingModule({
      controllers: [PurchaseQuotationsController],
      providers: [
        { provide: PurchaseQuotationsService, useValue: quotationsService },
        { provide: PurchaseNotesService, useValue: notesService },
        { provide: PurchaseQuotationsSummaryService, useValue: summaryService },
      ],
    }).compile();
    controller = moduleRef.get(PurchaseQuotationsController);
  });

  describe('forwarding to the services', () => {
    it('passes the query of the list and last-purchases routes', async () => {
      const listQuery = { q: 'RFQ-1' } as never;
      const lastPurchasesQuery = { itemIds: ['item-id'] } as never;

      await controller.getQuotations(listQuery);
      await controller.getLastPurchases(lastPurchasesQuery);

      expect(quotationsService.getQuotations).toHaveBeenCalledWith(listQuery);
      expect(quotationsService.getLastPurchases).toHaveBeenCalledWith(
        lastPurchasesQuery,
      );
    });

    it('sends the status stats to the summary service, not the main one', async () => {
      const query = { startDate: '2026-01-01' } as never;

      await controller.getQuotationStatusStats(query);

      expect(summaryService.getStatusStats).toHaveBeenCalledWith(query);
    });

    it('passes the id to detail and comparison, and the notes to their own service', async () => {
      await controller.getQuotation(quotationId);
      await controller.getQuotationComparison(quotationId);
      await controller.getRelatedNotes(quotationId);

      expect(quotationsService.getQuotation).toHaveBeenCalledWith(quotationId);
      expect(quotationsService.getQuotationComparison).toHaveBeenCalledWith(
        quotationId,
      );
      expect(notesService.getChainNotesFromQuotation).toHaveBeenCalledWith(
        quotationId,
      );
    });

    it('passes the body and the caller user id when creating', async () => {
      const body = { items: [] } as never;

      await controller.createQuotation(body, caller);

      expect(quotationsService.createQuotation).toHaveBeenCalledWith(
        body,
        'caller-user-id',
      );
    });

    it('passes the id and body when updating, without the caller', async () => {
      const body = { note: 'Mới', items: [] } as never;

      await controller.updateQuotation(quotationId, body);

      expect(quotationsService.updateQuotation).toHaveBeenCalledWith(
        quotationId,
        body,
      );
    });

    it('passes only the id when deleting', async () => {
      await controller.deleteQuotation(quotationId);

      expect(quotationsService.deleteQuotation).toHaveBeenCalledWith(
        quotationId,
      );
    });

    it('passes the caller user id when sending', async () => {
      await controller.sendQuotation(quotationId, caller);

      expect(quotationsService.sendQuotation).toHaveBeenCalledWith(
        quotationId,
        'caller-user-id',
      );
    });

    it('passes the winners and the caller user id when approving', async () => {
      const body = { selectedSuppliers: [] } as never;

      await controller.approveQuotation(quotationId, body, caller);

      expect(quotationsService.approveQuotation).toHaveBeenCalledWith(
        quotationId,
        body,
        'caller-user-id',
      );
    });

    it('passes the reason and the caller user id when rejecting and cancelling', async () => {
      const body = { reason: 'Giá cao' };

      await controller.rejectQuotation(quotationId, body, caller);
      await controller.cancelQuotation(quotationId, body, caller);

      expect(quotationsService.rejectQuotation).toHaveBeenCalledWith(
        quotationId,
        body,
        'caller-user-id',
      );
      expect(quotationsService.cancelQuotation).toHaveBeenCalledWith(
        quotationId,
        body,
        'caller-user-id',
      );
    });
  });

  describe('guards', () => {
    it.each([
      ['getQuotations', ['purchasing:read']],
      ['getLastPurchases', ['purchasing:read']],
      ['getQuotationStatusStats', ['purchasing:read']],
      ['getQuotation', ['purchasing:read']],
      ['getQuotationComparison', ['purchasing:read']],
      ['getRelatedNotes', ['purchasing:read']],
      ['createQuotation', ['purchasing:create']],
      ['updateQuotation', ['purchasing:update']],
      ['deleteQuotation', ['purchasing:delete']],
      ['sendQuotation', ['purchasing:update']],
      ['approveQuotation', ['purchasing:approve']],
      ['rejectQuotation', ['purchasing:approve']],
      ['cancelQuotation', ['purchasing:approve']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          PurchaseQuotationsController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getQuotations',
      'getLastPurchases',
      'getQuotationStatusStats',
      'getQuotation',
      'getQuotationComparison',
      'getRelatedNotes',
      'createQuotation',
      'updateQuotation',
      'deleteQuotation',
      'sendQuotation',
      'approveQuotation',
      'rejectQuotation',
      'cancelQuotation',
    ] as const)('keeps %s behind the token', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          PurchaseQuotationsController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
