import { Test } from '@nestjs/testing';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { PurchaseNotesService } from '../purchase-notes/purchase-notes.service';
import { PurchaseOrderPdfService } from './purchase-order-pdf.service';
import { PurchaseOrdersController } from './purchase-orders.controller';
import { PurchaseOrdersService } from './purchase-orders.service';
import { PurchaseOrdersSummaryService } from './purchase-orders-summary.service';

// `PurchaseOrderPdfService` kéo theo puppeteer (chỉ có bản ESM) nên jest không nạp được.
jest.mock('./purchase-order-pdf.service', () => ({
  PurchaseOrderPdfService: class {},
}));

describe('PurchaseOrdersController', () => {
  let controller: PurchaseOrdersController;
  let purchaseOrdersService: Record<string, jest.Mock>;
  let summaryService: Record<string, jest.Mock>;
  let pdfService: { exportPurchaseOrderPdf: jest.Mock };
  let notesService: { getChainNotesFromOrder: jest.Mock };
  const caller = { userId: 'caller-user-id' } as never;
  const purchaseOrderId = 'purchase-order-id';

  beforeEach(async () => {
    purchaseOrdersService = {
      getPurchaseOrders: jest.fn(),
      getPurchaseOrder: jest.fn(),
      updatePurchaseOrder: jest.fn(),
      updatePurchaseOrderAdvancePayment: jest.fn(),
      updatePurchaseOrderItem: jest.fn(),
      confirmPurchaseOrder: jest.fn(),
      cancelPurchaseOrder: jest.fn(),
      closePurchaseOrder: jest.fn(),
    };
    summaryService = {
      getSupplierValueSummary: jest.fn(),
      getOverduePurchaseOrders: jest.fn(),
    };
    pdfService = { exportPurchaseOrderPdf: jest.fn() };
    notesService = { getChainNotesFromOrder: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      controllers: [PurchaseOrdersController],
      providers: [
        { provide: PurchaseOrdersService, useValue: purchaseOrdersService },
        { provide: PurchaseOrdersSummaryService, useValue: summaryService },
        { provide: PurchaseOrderPdfService, useValue: pdfService },
        { provide: PurchaseNotesService, useValue: notesService },
      ],
    }).compile();
    controller = moduleRef.get(PurchaseOrdersController);
  });

  describe('forwarding to the services', () => {
    it('passes the query of the list and of each summary route to its own service', async () => {
      const query = { q: 'DMH-1' } as never;

      await controller.getPurchaseOrders(query);
      await controller.getPurchaseOrderSupplierValueSummary(query);
      await controller.getOverduePurchaseOrders(query);

      expect(purchaseOrdersService.getPurchaseOrders).toHaveBeenCalledWith(
        query,
      );
      expect(summaryService.getSupplierValueSummary).toHaveBeenCalledWith(
        query,
      );
      expect(summaryService.getOverduePurchaseOrders).toHaveBeenCalledWith(
        query,
      );
    });

    it('passes the id to detail, PDF and notes, each going to its own service', async () => {
      await controller.getPurchaseOrder(purchaseOrderId);
      await controller.exportPurchaseOrderPdf(purchaseOrderId);
      await controller.getRelatedNotes(purchaseOrderId);

      expect(purchaseOrdersService.getPurchaseOrder).toHaveBeenCalledWith(
        purchaseOrderId,
      );
      expect(pdfService.exportPurchaseOrderPdf).toHaveBeenCalledWith(
        purchaseOrderId,
      );
      expect(notesService.getChainNotesFromOrder).toHaveBeenCalledWith(
        purchaseOrderId,
      );
    });

    it('passes the id and the body when updating the order and a line', async () => {
      const body = { note: 'x' } as never;

      await controller.updatePurchaseOrder(purchaseOrderId, body);
      await controller.updatePurchaseOrderItem(
        purchaseOrderId,
        'purchase-order-item-id',
        body,
      );

      expect(purchaseOrdersService.updatePurchaseOrder).toHaveBeenCalledWith(
        purchaseOrderId,
        body,
      );
      expect(
        purchaseOrdersService.updatePurchaseOrderItem,
      ).toHaveBeenCalledWith(purchaseOrderId, 'purchase-order-item-id', body);
    });

    it('passes the caller user id with the id and the body for the advance payment', async () => {
      const body = { advancePaymentAmount: 1000 } as never;

      await controller.updatePurchaseOrderAdvancePayment(
        purchaseOrderId,
        body,
        caller,
      );

      expect(
        purchaseOrdersService.updatePurchaseOrderAdvancePayment,
      ).toHaveBeenCalledWith(purchaseOrderId, body, 'caller-user-id');
    });

    it('passes the caller user id when confirming', async () => {
      await controller.confirmPurchaseOrder(purchaseOrderId, caller);

      expect(purchaseOrdersService.confirmPurchaseOrder).toHaveBeenCalledWith(
        purchaseOrderId,
        'caller-user-id',
      );
    });

    it('passes the body and the caller user id when cancelling and closing', async () => {
      const body = { reason: 'x' } as never;

      await controller.cancelPurchaseOrder(purchaseOrderId, body, caller);
      await controller.closePurchaseOrder(purchaseOrderId, body, caller);

      expect(purchaseOrdersService.cancelPurchaseOrder).toHaveBeenCalledWith(
        purchaseOrderId,
        body,
        'caller-user-id',
      );
      expect(purchaseOrdersService.closePurchaseOrder).toHaveBeenCalledWith(
        purchaseOrderId,
        body,
        'caller-user-id',
      );
    });
  });

  describe('guards', () => {
    it.each([
      ['getPurchaseOrders', ['purchasing:read']],
      ['getPurchaseOrderSupplierValueSummary', ['purchasing:read']],
      ['getOverduePurchaseOrders', ['purchasing:read']],
      ['getPurchaseOrder', ['purchasing:read']],
      ['updatePurchaseOrder', ['purchasing:update']],
      ['updatePurchaseOrderAdvancePayment', ['purchasing:update']],
      ['updatePurchaseOrderItem', ['purchasing:update']],
      ['confirmPurchaseOrder', ['purchasing:update']],
      ['cancelPurchaseOrder', ['purchasing:approve']],
      ['closePurchaseOrder', ['purchasing:approve']],
      ['exportPurchaseOrderPdf', ['purchasing:read']],
      ['getRelatedNotes', ['purchasing:read']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          PurchaseOrdersController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getPurchaseOrders',
      'getPurchaseOrderSupplierValueSummary',
      'getOverduePurchaseOrders',
      'getPurchaseOrder',
      'updatePurchaseOrder',
      'updatePurchaseOrderAdvancePayment',
      'updatePurchaseOrderItem',
      'confirmPurchaseOrder',
      'cancelPurchaseOrder',
      'closePurchaseOrder',
      'exportPurchaseOrderPdf',
      'getRelatedNotes',
    ] as const)('keeps %s behind a JWT', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          PurchaseOrdersController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
