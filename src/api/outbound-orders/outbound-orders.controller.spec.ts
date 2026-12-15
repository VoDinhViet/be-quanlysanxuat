import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { OutboundOrderPdfService } from './outbound-order-pdf.service.js';
import { OutboundOrdersController } from './outbound-orders.controller.js';
import { OutboundOrdersService } from './outbound-orders.service.js';
import { OutboundOrdersSummaryService } from './outbound-orders-summary.service.js';

// `OutboundOrderPdfService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('./outbound-order-pdf.service.js', () => ({
  OutboundOrderPdfService: class {},
}));

describe('OutboundOrdersController', () => {
  let controller: OutboundOrdersController;
  let outboundOrdersService: Record<string, Mock>;
  let summaryService: { getPendingDeliveryOutboundOrders: Mock };
  let pdfService: { exportOutboundOrderPdf: Mock };
  const caller = { userId: 'caller-user-id' } as never;
  const outboundOrderId = 'outbound-order-id';

  beforeEach(async () => {
    outboundOrdersService = {
      getOutboundOrders: vi.fn(),
      getOutboundOrderStats: vi.fn(),
      getUnfulfilledOrderItems: vi.fn(),
      exportOutboundOrders: vi.fn(),
      getOutboundOrder: vi.fn(),
      getOutboundOrderItems: vi.fn(),
      createOutboundOrder: vi.fn(),
      updateOutboundOrder: vi.fn(),
      sendOutboundOrder: vi.fn(),
      approveOutboundOrder: vi.fn(),
      rejectOutboundOrder: vi.fn(),
      updateOutboundOrderInvoice: vi.fn(),
      cancelOutboundOrder: vi.fn(),
      deleteOutboundOrder: vi.fn(),
    };
    summaryService = { getPendingDeliveryOutboundOrders: vi.fn() };
    pdfService = { exportOutboundOrderPdf: vi.fn() };

    const moduleRef = await Test.createTestingModule({
      controllers: [OutboundOrdersController],
      providers: [
        { provide: OutboundOrdersService, useValue: outboundOrdersService },
        { provide: OutboundOrdersSummaryService, useValue: summaryService },
        { provide: OutboundOrderPdfService, useValue: pdfService },
      ],
    }).compile();
    controller = moduleRef.get(OutboundOrdersController);
  });

  describe('forwarding to the services', () => {
    it('passes the query of each read route to its service', async () => {
      const query = { q: 'DO-1' } as never;

      await controller.getOutboundOrders(query);
      await controller.getOutboundOrderStats(query);
      await controller.getUnfulfilledOrderItems(query);
      await controller.exportOutboundOrders(query);
      await controller.getPendingDeliveryOutboundOrders(query);

      expect(outboundOrdersService.getOutboundOrders).toHaveBeenCalledWith(
        query,
      );
      expect(outboundOrdersService.getOutboundOrderStats).toHaveBeenCalledWith(
        query,
      );
      expect(
        outboundOrdersService.getUnfulfilledOrderItems,
      ).toHaveBeenCalledWith(query);
      expect(outboundOrdersService.exportOutboundOrders).toHaveBeenCalledWith(
        query,
      );
      expect(
        summaryService.getPendingDeliveryOutboundOrders,
      ).toHaveBeenCalledWith(query);
    });

    it('passes the id to detail, lines and PDF, the PDF going to its own service', async () => {
      await controller.getOutboundOrder(outboundOrderId);
      await controller.getOutboundOrderItems(outboundOrderId);
      await controller.exportOutboundOrderPdf(outboundOrderId);

      expect(outboundOrdersService.getOutboundOrder).toHaveBeenCalledWith(
        outboundOrderId,
      );
      expect(outboundOrdersService.getOutboundOrderItems).toHaveBeenCalledWith(
        outboundOrderId,
      );
      expect(pdfService.exportOutboundOrderPdf).toHaveBeenCalledWith(
        outboundOrderId,
      );
    });

    it('passes the body and the caller user id when creating', async () => {
      const body = { customerId: 'customer-id' } as never;

      await controller.createOutboundOrder(body, caller);

      expect(outboundOrdersService.createOutboundOrder).toHaveBeenCalledWith(
        body,
        'caller-user-id',
      );
    });

    it('passes the id and body when updating, without the caller', async () => {
      const body = { note: 'Mới' } as never;

      await controller.updateOutboundOrder(outboundOrderId, body);

      expect(outboundOrdersService.updateOutboundOrder).toHaveBeenCalledWith(
        outboundOrderId,
        body,
      );
    });

    it('passes the caller user id when sending and approving', async () => {
      await controller.sendOutboundOrder(outboundOrderId, caller);
      await controller.approveOutboundOrder(outboundOrderId, caller);

      expect(outboundOrdersService.sendOutboundOrder).toHaveBeenCalledWith(
        outboundOrderId,
        'caller-user-id',
      );
      expect(outboundOrdersService.approveOutboundOrder).toHaveBeenCalledWith(
        outboundOrderId,
        'caller-user-id',
      );
    });

    it('passes the reason and the caller user id when rejecting', async () => {
      const body = { reason: 'Sai số lượng' };

      await controller.rejectOutboundOrder(outboundOrderId, body, caller);

      expect(outboundOrdersService.rejectOutboundOrder).toHaveBeenCalledWith(
        outboundOrderId,
        body,
        'caller-user-id',
      );
    });

    it('passes the invoice body and the caller user id', async () => {
      const body = { invoiceNo: 'HD-1', invoiceDate: new Date('2026-12-01') };

      await controller.updateOutboundOrderInvoice(
        outboundOrderId,
        body,
        caller,
      );

      expect(
        outboundOrdersService.updateOutboundOrderInvoice,
      ).toHaveBeenCalledWith(outboundOrderId, body, 'caller-user-id');
    });

    it('passes only the id when cancelling and deleting', async () => {
      await controller.cancelOutboundOrder(outboundOrderId);
      await controller.deleteOutboundOrder(outboundOrderId);

      expect(outboundOrdersService.cancelOutboundOrder).toHaveBeenCalledWith(
        outboundOrderId,
      );
      expect(outboundOrdersService.deleteOutboundOrder).toHaveBeenCalledWith(
        outboundOrderId,
      );
    });
  });

  describe('guards', () => {
    it.each([
      ['getOutboundOrders', ['outbound:read']],
      ['getOutboundOrderStats', ['outbound:read']],
      ['getPendingDeliveryOutboundOrders', ['outbound:read']],
      ['getUnfulfilledOrderItems', ['outbound:read']],
      ['exportOutboundOrders', ['outbound:read']],
      ['getOutboundOrder', ['outbound:read']],
      ['exportOutboundOrderPdf', ['outbound:read']],
      ['getOutboundOrderItems', ['outbound:read']],
      ['createOutboundOrder', ['outbound:create']],
      ['updateOutboundOrder', ['outbound:update']],
      ['sendOutboundOrder', ['outbound:update']],
      ['approveOutboundOrder', ['outbound:approve']],
      ['rejectOutboundOrder', ['outbound:approve']],
      ['updateOutboundOrderInvoice', ['outbound:invoice']],
      ['cancelOutboundOrder', ['outbound:update']],
      ['deleteOutboundOrder', ['outbound:delete']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          OutboundOrdersController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getOutboundOrders',
      'getOutboundOrderStats',
      'getPendingDeliveryOutboundOrders',
      'getUnfulfilledOrderItems',
      'exportOutboundOrders',
      'getOutboundOrder',
      'exportOutboundOrderPdf',
      'getOutboundOrderItems',
      'createOutboundOrder',
      'updateOutboundOrder',
      'sendOutboundOrder',
      'approveOutboundOrder',
      'rejectOutboundOrder',
      'updateOutboundOrderInvoice',
      'cancelOutboundOrder',
      'deleteOutboundOrder',
    ] as const)('keeps %s behind a JWT', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          OutboundOrdersController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
