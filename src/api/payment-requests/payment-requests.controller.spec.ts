import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PaymentRequestItemsService } from './payment-request-items.service.js';
import { PaymentRequestPdfService } from './payment-request-pdf.service.js';
import { PaymentRequestsController } from './payment-requests.controller.js';
import { PaymentRequestsService } from './payment-requests.service.js';
import { PaymentRequestsSummaryService } from './payment-requests-summary.service.js';

vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));

describe('PaymentRequestsController', () => {
  let controller: PaymentRequestsController;
  let paymentRequestsService: Record<string, Mock>;
  let summaryService: Record<string, Mock>;
  let itemsService: Record<string, Mock>;
  const caller = { userId: 'caller-user-id' } as never;
  const paymentRequestId = 'payment-request-id';

  beforeEach(async () => {
    paymentRequestsService = {
      getPaymentRequests: vi.fn(),
      exportPaymentRequests: vi.fn(),
      getPaymentRequest: vi.fn(),
      markPaymentRequestPaid: vi.fn(),
      sendPaymentRequest: vi.fn(),
      rejectPaymentRequest: vi.fn(),
      updatePaymentRequestInvoice: vi.fn(),
      updatePaymentRequestNote: vi.fn(),
      updatePaymentRequestFiles: vi.fn(),
      updatePaymentRequestUrgency: vi.fn(),
      updatePaymentRequestExtraCost: vi.fn(),
      cancelPaymentRequest: vi.fn(),
      getPaymentRequestLogs: vi.fn(),
    };
    itemsService = {
      createPaymentRequest: vi.fn(),
      getBillableItems: vi.fn(),
      addItems: vi.fn(),
      updateItem: vi.fn(),
      removeItem: vi.fn(),
    };
    summaryService = {
      getOverduePaymentRequests: vi.fn(),
      getValueSummary: vi.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [PaymentRequestsController],
      providers: [
        { provide: PaymentRequestsService, useValue: paymentRequestsService },
        { provide: PaymentRequestItemsService, useValue: itemsService },
        { provide: PaymentRequestsSummaryService, useValue: summaryService },
        { provide: PaymentRequestPdfService, useValue: {} },
      ],
    }).compile();
    controller = moduleRef.get(PaymentRequestsController);
  });

  describe('forwarding to the services', () => {
    it('passes the query of each read route to its service', async () => {
      const query = { q: 'YCTT-00001' } as never;

      await controller.getPaymentRequests(query);
      await controller.exportPaymentRequests(query);
      await controller.getOverduePaymentRequests(query);
      await controller.getPaymentRequestValueSummary(query);

      expect(paymentRequestsService.getPaymentRequests).toHaveBeenCalledWith(
        query,
      );
      expect(paymentRequestsService.exportPaymentRequests).toHaveBeenCalledWith(
        query,
      );
      expect(summaryService.getOverduePaymentRequests).toHaveBeenCalledWith(
        query,
      );
      expect(summaryService.getValueSummary).toHaveBeenCalledWith(query);
    });

    it('passes the id to the detail route', async () => {
      await controller.getPaymentRequest(paymentRequestId);

      expect(paymentRequestsService.getPaymentRequest).toHaveBeenCalledWith(
        paymentRequestId,
      );
    });

    it('passes the id and the query to the logs route', async () => {
      const query = { limit: 5 } as never;

      await controller.getPaymentRequestLogs(paymentRequestId, query);

      expect(paymentRequestsService.getPaymentRequestLogs).toHaveBeenCalledWith(
        paymentRequestId,
        query,
      );
    });

    it('passes the caller user id when marking paid and sending', async () => {
      await controller.markPaymentRequestPaid(paymentRequestId, caller);
      await controller.sendPaymentRequest(paymentRequestId, caller);

      for (const handler of ['markPaymentRequestPaid', 'sendPaymentRequest']) {
        expect(paymentRequestsService[handler]).toHaveBeenCalledWith(
          paymentRequestId,
          'caller-user-id',
        );
      }
    });

    it('passes the body and the caller user id when creating a request from receipt lines', async () => {
      const body = { supplierId: 'supplier-id', items: [] } as never;

      await controller.createPaymentRequest(body, caller);

      expect(itemsService.createPaymentRequest).toHaveBeenCalledWith(
        body,
        'caller-user-id',
      );
    });

    it('asks for the billable lines of the supplier in the query', async () => {
      await controller.getBillableItems({ supplierId: 'supplier-id' });

      expect(itemsService.getBillableItems).toHaveBeenCalledWith('supplier-id');
    });

    it('passes the ids, the body and the caller user id to the line routes', async () => {
      const added = { items: [] } as never;
      const updated = { billedQuantity: 2 };

      await controller.addPaymentRequestItems(paymentRequestId, added, caller);
      await controller.updatePaymentRequestItem(
        paymentRequestId,
        'item-id',
        updated,
        caller,
      );
      await controller.removePaymentRequestItem(
        paymentRequestId,
        'item-id',
        caller,
      );

      expect(itemsService.addItems).toHaveBeenCalledWith(
        paymentRequestId,
        added,
        'caller-user-id',
      );
      expect(itemsService.updateItem).toHaveBeenCalledWith(
        paymentRequestId,
        'item-id',
        updated,
        'caller-user-id',
      );
      expect(itemsService.removeItem).toHaveBeenCalledWith(
        paymentRequestId,
        'item-id',
        'caller-user-id',
      );
    });

    it('passes the body and the caller user id when rejecting and cancelling', async () => {
      const body = { reason: 'Sai số tiền' };

      await controller.rejectPaymentRequest(paymentRequestId, body, caller);
      await controller.cancelPaymentRequest(paymentRequestId, body, caller);

      expect(paymentRequestsService.rejectPaymentRequest).toHaveBeenCalledWith(
        paymentRequestId,
        body,
        'caller-user-id',
      );
      expect(paymentRequestsService.cancelPaymentRequest).toHaveBeenCalledWith(
        paymentRequestId,
        body,
        'caller-user-id',
      );
    });

    it('passes the body and the caller user id when updating the extra cost', async () => {
      const body = { extraCost: 500, extraCostNote: 'Phí bốc dỡ' };

      await controller.updatePaymentRequestExtraCost(
        paymentRequestId,
        body,
        caller,
      );

      expect(
        paymentRequestsService.updatePaymentRequestExtraCost,
      ).toHaveBeenCalledWith(paymentRequestId, body, 'caller-user-id');
    });

    it('passes only the id and body when editing the invoice, note, files and urgency', async () => {
      await controller.updatePaymentRequestInvoice(paymentRequestId, {
        supplierInvoiceNo: 'HD-1',
      });
      await controller.updatePaymentRequestNote(paymentRequestId, {
        note: 'Ghi chú',
      });
      await controller.updatePaymentRequestFiles(paymentRequestId, {
        fileIds: ['file-id'],
      });
      await controller.updatePaymentRequestUrgency(paymentRequestId, {
        isUrgent: true,
      });

      expect(
        paymentRequestsService.updatePaymentRequestInvoice,
      ).toHaveBeenCalledWith(paymentRequestId, { supplierInvoiceNo: 'HD-1' });
      expect(
        paymentRequestsService.updatePaymentRequestNote,
      ).toHaveBeenCalledWith(paymentRequestId, { note: 'Ghi chú' });
      expect(
        paymentRequestsService.updatePaymentRequestFiles,
      ).toHaveBeenCalledWith(paymentRequestId, { fileIds: ['file-id'] });
      expect(
        paymentRequestsService.updatePaymentRequestUrgency,
      ).toHaveBeenCalledWith(paymentRequestId, { isUrgent: true });
    });
  });

  describe('guards', () => {
    it.each([
      ['getPaymentRequests', ['purchasing:read']],
      ['exportPaymentRequests', ['purchasing:read']],
      ['getOverduePaymentRequests', ['purchasing:read']],
      ['getPaymentRequestValueSummary', ['purchasing:read']],
      ['getPaymentRequest', ['purchasing:read']],
      ['getPaymentRequestLogs', ['purchasing:read']],
      ['markPaymentRequestPaid', ['purchasing:approve']],
      ['rejectPaymentRequest', ['purchasing:approve']],
      ['cancelPaymentRequest', ['purchasing:approve']],
      ['createPaymentRequest', ['purchasing:create']],
      ['getBillableItems', ['purchasing:read']],
      ['addPaymentRequestItems', ['purchasing:update']],
      ['updatePaymentRequestItem', ['purchasing:update']],
      ['removePaymentRequestItem', ['purchasing:update']],
      ['sendPaymentRequest', ['purchasing:update']],
      ['updatePaymentRequestInvoice', ['purchasing:update']],
      ['updatePaymentRequestNote', ['purchasing:update']],
      ['updatePaymentRequestFiles', ['purchasing:update']],
      ['updatePaymentRequestUrgency', ['purchasing:update']],
      ['updatePaymentRequestExtraCost', ['purchasing:update']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          PaymentRequestsController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getPaymentRequests',
      'exportPaymentRequests',
      'getOverduePaymentRequests',
      'getPaymentRequestValueSummary',
      'getPaymentRequest',
      'getPaymentRequestLogs',
      'markPaymentRequestPaid',
      'rejectPaymentRequest',
      'cancelPaymentRequest',
      'createPaymentRequest',
      'getBillableItems',
      'addPaymentRequestItems',
      'updatePaymentRequestItem',
      'removePaymentRequestItem',
      'sendPaymentRequest',
      'updatePaymentRequestInvoice',
      'updatePaymentRequestNote',
      'updatePaymentRequestFiles',
      'updatePaymentRequestUrgency',
      'updatePaymentRequestExtraCost',
    ] as const)('keeps %s behind a JWT', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          PaymentRequestsController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
