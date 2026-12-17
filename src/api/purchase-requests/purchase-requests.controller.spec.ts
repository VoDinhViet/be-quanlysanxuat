import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PurchaseNotesService } from '../purchase-notes/purchase-notes.service.js';
import { PurchaseRequestsController } from './purchase-requests.controller.js';
import { PurchaseRequestsArchiveService } from './purchase-requests.archive.service.js';
import { PurchaseRequestsService } from './purchase-requests.service.js';
import { PurchaseRequestsSummaryService } from './purchase-requests-summary.service.js';

// `PurchaseRequestsService` kéo theo `PdfRendererService` và puppeteer (chỉ có bản ESM).
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

describe('PurchaseRequestsController', () => {
  let controller: PurchaseRequestsController;
  let purchaseRequestsService: Record<string, Mock>;
  let purchaseNotesService: { getChainNotesFromRequest: Mock };
  let summaryService: { getStuckPurchaseRequests: Mock };
  const caller = { userId: 'caller-user-id' } as never;
  const purchaseRequestId = 'purchase-request-id';
  const purchaseRequestItemId = 'purchase-request-item-id';

  beforeEach(async () => {
    purchaseRequestsService = {
      getPurchaseRequests: vi.fn(),
      getPurchaseRequest: vi.fn(),
      createPurchaseRequest: vi.fn(),
      deletePurchaseRequest: vi.fn(),
      sendPurchaseRequest: vi.fn(),
      approvePurchaseRequest: vi.fn(),
      rejectPurchaseRequest: vi.fn(),
      createPurchaseRequestItems: vi.fn(),
      updatePurchaseRequestItem: vi.fn(),
      deletePurchaseRequestItem: vi.fn(),
      updatePurchaseRequestItemPurchasable: vi.fn(),
      updatePurchaseRequestNote: vi.fn(),
      updatePurchaseRequestNeededDate: vi.fn(),
      exportPurchaseRequestPdf: vi.fn(),
    };
    purchaseNotesService = { getChainNotesFromRequest: vi.fn() };
    summaryService = { getStuckPurchaseRequests: vi.fn() };

    const moduleRef = await Test.createTestingModule({
      controllers: [PurchaseRequestsController],
      providers: [
        { provide: PurchaseRequestsService, useValue: purchaseRequestsService },
        { provide: PurchaseRequestsArchiveService, useValue: {} },
        { provide: PurchaseNotesService, useValue: purchaseNotesService },
        { provide: PurchaseRequestsSummaryService, useValue: summaryService },
      ],
    }).compile();
    controller = moduleRef.get(PurchaseRequestsController);
  });

  describe('forwarding to the services', () => {
    it('passes the query to the list and to the stuck summary, which has its own service', async () => {
      const query = { q: 'DXMH' } as never;

      await controller.getPurchaseRequests(query);
      await controller.getStuckPurchaseRequests(query);

      expect(purchaseRequestsService.getPurchaseRequests).toHaveBeenCalledWith(
        query,
      );
      expect(summaryService.getStuckPurchaseRequests).toHaveBeenCalledWith(
        query,
      );
    });

    it('passes the id to detail and PDF, and to the related notes of the notes service', async () => {
      await controller.getPurchaseRequest(purchaseRequestId);
      await controller.exportPurchaseRequestPdf(purchaseRequestId);
      await controller.getRelatedNotes(purchaseRequestId);

      expect(purchaseRequestsService.getPurchaseRequest).toHaveBeenCalledWith(
        purchaseRequestId,
      );
      expect(
        purchaseRequestsService.exportPurchaseRequestPdf,
      ).toHaveBeenCalledWith(purchaseRequestId);
      expect(
        purchaseNotesService.getChainNotesFromRequest,
      ).toHaveBeenCalledWith(purchaseRequestId);
    });

    it('passes the body and the caller user id when creating', async () => {
      const body = { note: 'Bổ sung' } as never;

      await controller.createPurchaseRequest(body, caller);

      expect(
        purchaseRequestsService.createPurchaseRequest,
      ).toHaveBeenCalledWith(body, 'caller-user-id');
    });

    it('passes the caller user id when sending and approving', async () => {
      await controller.sendPurchaseRequest(purchaseRequestId, caller);
      await controller.approvePurchaseRequest(purchaseRequestId, caller);

      expect(purchaseRequestsService.sendPurchaseRequest).toHaveBeenCalledWith(
        purchaseRequestId,
        'caller-user-id',
      );
      expect(
        purchaseRequestsService.approvePurchaseRequest,
      ).toHaveBeenCalledWith(purchaseRequestId, 'caller-user-id');
    });

    it('passes the reason and the caller user id when rejecting', async () => {
      const body = { reason: 'Thiếu quy cách' };

      await controller.rejectPurchaseRequest(purchaseRequestId, body, caller);

      expect(
        purchaseRequestsService.rejectPurchaseRequest,
      ).toHaveBeenCalledWith(purchaseRequestId, body, 'caller-user-id');
    });

    it('passes only the id when deleting', async () => {
      await controller.deletePurchaseRequest(purchaseRequestId);

      expect(
        purchaseRequestsService.deletePurchaseRequest,
      ).toHaveBeenCalledWith(purchaseRequestId);
    });

    it('passes ids and bodies to the line routes without the caller', async () => {
      const itemsBody = { items: [] };
      const lineBody = { quantity: 2 };

      await controller.createPurchaseRequestItems(purchaseRequestId, itemsBody);
      await controller.updatePurchaseRequestItem(
        purchaseRequestId,
        purchaseRequestItemId,
        lineBody,
      );
      await controller.deletePurchaseRequestItem(
        purchaseRequestId,
        purchaseRequestItemId,
      );

      expect(
        purchaseRequestsService.createPurchaseRequestItems,
      ).toHaveBeenCalledWith(purchaseRequestId, itemsBody);
      expect(
        purchaseRequestsService.updatePurchaseRequestItem,
      ).toHaveBeenCalledWith(
        purchaseRequestId,
        purchaseRequestItemId,
        lineBody,
      );
      expect(
        purchaseRequestsService.deletePurchaseRequestItem,
      ).toHaveBeenCalledWith(purchaseRequestId, purchaseRequestItemId);
    });

    it('passes the caller user id when marking a line purchasable', async () => {
      const body = { requiresPurchase: false };

      await controller.updatePurchaseRequestItemPurchasable(
        purchaseRequestId,
        purchaseRequestItemId,
        body,
        caller,
      );

      expect(
        purchaseRequestsService.updatePurchaseRequestItemPurchasable,
      ).toHaveBeenCalledWith(
        purchaseRequestId,
        purchaseRequestItemId,
        body,
        'caller-user-id',
      );
    });

    it('passes the id and body when changing the note and the needed date', async () => {
      const noteBody = { note: 'Mới' };
      const dateBody = { neededDate: new Date('2026-12-30') };

      await controller.updatePurchaseRequestNote(purchaseRequestId, noteBody);
      await controller.updatePurchaseRequestNeededDate(
        purchaseRequestId,
        dateBody,
      );

      expect(
        purchaseRequestsService.updatePurchaseRequestNote,
      ).toHaveBeenCalledWith(purchaseRequestId, noteBody);
      expect(
        purchaseRequestsService.updatePurchaseRequestNeededDate,
      ).toHaveBeenCalledWith(purchaseRequestId, dateBody);
    });
  });

  describe('guards', () => {
    it.each([
      ['getPurchaseRequests', ['purchase-requests:read']],
      ['getStuckPurchaseRequests', ['purchase-requests:read']],
      ['getPurchaseRequest', ['purchase-requests:read']],
      ['exportPurchaseRequestPdf', ['purchase-requests:read']],
      ['getRelatedNotes', ['purchase-requests:read']],
      ['createPurchaseRequest', ['purchase-requests:create']],
      ['deletePurchaseRequest', ['purchase-requests:delete']],
      ['sendPurchaseRequest', ['purchase-requests:update']],
      ['approvePurchaseRequest', ['purchase-requests:approve']],
      ['rejectPurchaseRequest', ['purchase-requests:approve']],
      ['createPurchaseRequestItems', ['purchase-requests:update']],
      ['updatePurchaseRequestItem', ['purchase-requests:update']],
      ['deletePurchaseRequestItem', ['purchase-requests:update']],
      ['updatePurchaseRequestItemPurchasable', ['purchase-requests:update']],
      ['updatePurchaseRequestNote', ['purchase-requests:update']],
      ['updatePurchaseRequestNeededDate', ['purchase-requests:update']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          PurchaseRequestsController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getPurchaseRequests',
      'getStuckPurchaseRequests',
      'getPurchaseRequest',
      'exportPurchaseRequestPdf',
      'getRelatedNotes',
      'createPurchaseRequest',
      'deletePurchaseRequest',
      'sendPurchaseRequest',
      'approvePurchaseRequest',
      'rejectPurchaseRequest',
      'createPurchaseRequestItems',
      'updatePurchaseRequestItem',
      'deletePurchaseRequestItem',
      'updatePurchaseRequestItemPurchasable',
      'updatePurchaseRequestNote',
      'updatePurchaseRequestNeededDate',
    ] as const)('keeps %s behind a JWT', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          PurchaseRequestsController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
