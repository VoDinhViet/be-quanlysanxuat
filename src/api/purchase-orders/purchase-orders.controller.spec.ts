import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PurchaseNotesService } from '../purchase-notes/purchase-notes.service.js';
import { PurchaseOrderPdfService } from './purchase-order-pdf.service.js';
import { PurchaseOrdersController } from './purchase-orders.controller.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';
import { PurchaseOrdersSummaryService } from './purchase-orders-summary.service.js';

// `PurchaseOrderPdfService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('./purchase-order-pdf.service.js', () => ({
  PurchaseOrderPdfService: class {},
}));

describe('PurchaseOrdersController', () => {
  let controller: PurchaseOrdersController;
  let purchaseOrdersService: Record<string, Mock>;
  let summaryService: Record<string, Mock>;
  let pdfService: { exportPurchaseOrderPdf: Mock };
  let notesService: { getChainNotesFromOrder: Mock };
  const caller = { userId: 'caller-user-id' } as never;
  const purchaseOrderId = 'purchase-order-id';

  beforeEach(async () => {
    purchaseOrdersService = {
      getPurchaseOrders: vi.fn(),
      getPurchaseOrder: vi.fn(),
      updatePurchaseOrder: vi.fn(),
      updatePurchaseOrderAdvancePayment: vi.fn(),
      updatePurchaseOrderItem: vi.fn(),
      confirmPurchaseOrder: vi.fn(),
      cancelPurchaseOrder: vi.fn(),
      closePurchaseOrder: vi.fn(),
    };
    summaryService = {
      getSupplierValueSummary: vi.fn(),
      getOverduePurchaseOrders: vi.fn(),
    };
    pdfService = { exportPurchaseOrderPdf: vi.fn() };
    notesService = { getChainNotesFromOrder: vi.fn() };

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
