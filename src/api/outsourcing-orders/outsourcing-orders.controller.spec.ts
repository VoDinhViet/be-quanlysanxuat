import { Test } from '@nestjs/testing';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { OperationAccessService } from '../operations/operation-access.service';
import { OutsourcingOrderPdfService } from './outsourcing-order-pdf.service';
import { OutsourcingOrdersController } from './outsourcing-orders.controller';
import { OutsourcingOrdersService } from './outsourcing-orders.service';
import { OutsourcingOrdersSummaryService } from './outsourcing-orders-summary.service';

// `OutsourcingOrderPdfService` kéo theo puppeteer (chỉ có bản ESM) nên jest không nạp được.
jest.mock('./outsourcing-order-pdf.service', () => ({
  OutsourcingOrderPdfService: class {},
}));

describe('OutsourcingOrdersController', () => {
  let controller: OutsourcingOrdersController;
  let outsourcingOrdersService: Record<string, jest.Mock>;
  let summaryService: Record<string, jest.Mock>;
  let pdfService: { exportOutsourcingOrderPdf: jest.Mock };
  let operationAccess: { assertCanAccess: jest.Mock };
  const caller = { sub: 'credential-id', userId: 'caller-user-id' } as never;
  const orderId = 'outsourcing-order-id';

  beforeEach(async () => {
    outsourcingOrdersService = {
      getOutsourcingOrders: jest.fn(),
      getOutsourceableOperations: jest.fn(),
      getOutsourcingOrder: jest.fn(),
      getOrderItems: jest.fn(),
      createOutsourcingOrder: jest.fn(),
      createStandaloneOutsourcingOrder: jest.fn(),
      updateStandaloneOutsourcingOrder: jest.fn(),
      updateOutsourcingOrder: jest.fn(),
      submitOutsourcingOrder: jest.fn(),
      approveOutsourcingOrder: jest.fn(),
      rejectOutsourcingOrder: jest.fn(),
      confirmSendOutsourcingOrder: jest.fn(),
      cancelOutsourcingOrder: jest.fn(),
    };
    summaryService = {
      getOrderSummary: jest.fn(),
      getOverdueOrders: jest.fn(),
    };
    pdfService = { exportOutsourcingOrderPdf: jest.fn() };
    operationAccess = {
      assertCanAccess: jest.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [OutsourcingOrdersController],
      providers: [
        {
          provide: OutsourcingOrdersService,
          useValue: outsourcingOrdersService,
        },
        { provide: OutsourcingOrdersSummaryService, useValue: summaryService },
        { provide: OutsourcingOrderPdfService, useValue: pdfService },
        { provide: OperationAccessService, useValue: operationAccess },
      ],
    }).compile();
    controller = moduleRef.get(OutsourcingOrdersController);
  });

  describe('forwarding to the services', () => {
    it('passes the query to the list and to each summary route, each to its own service', async () => {
      const query = { q: 'OS-OUT-1' } as never;

      await controller.getOutsourcingOrders(query);
      await controller.getOutsourcingOrderSummary(query);
      await controller.getOverdueOutsourcingOrders(query);

      expect(
        outsourcingOrdersService.getOutsourcingOrders,
      ).toHaveBeenCalledWith(query);
      expect(summaryService.getOrderSummary).toHaveBeenCalledWith(query);
      expect(summaryService.getOverdueOrders).toHaveBeenCalledWith(query);
    });

    it('passes the id to detail, lines and PDF, the PDF going to its own service', async () => {
      await controller.getOutsourcingOrder(orderId);
      await controller.getOrderItems(orderId);
      await controller.exportOutsourcingOrderPdf(orderId);

      expect(outsourcingOrdersService.getOutsourcingOrder).toHaveBeenCalledWith(
        orderId,
      );
      expect(outsourcingOrdersService.getOrderItems).toHaveBeenCalledWith(
        orderId,
      );
      expect(pdfService.exportOutsourcingOrderPdf).toHaveBeenCalledWith(
        orderId,
      );
    });

    it('passes the body and the caller user id when creating', async () => {
      const body = { supplierId: 'supplier-id' } as never;

      await controller.createOutsourcingOrder(body, caller);
      await controller.createStandaloneOutsourcingOrder(body, caller);

      expect(
        outsourcingOrdersService.createOutsourcingOrder,
      ).toHaveBeenCalledWith(body, 'caller-user-id');
      expect(
        outsourcingOrdersService.createStandaloneOutsourcingOrder,
      ).toHaveBeenCalledWith(body, 'caller-user-id');
    });

    it('passes the id and the body when updating, the standalone route to its own method', async () => {
      const body = { supplierId: 'supplier-id' } as never;

      await controller.updateOutsourcingOrder(orderId, body);
      await controller.updateStandaloneOutsourcingOrder(orderId, body);

      expect(
        outsourcingOrdersService.updateOutsourcingOrder,
      ).toHaveBeenCalledWith(orderId, body);
      expect(
        outsourcingOrdersService.updateStandaloneOutsourcingOrder,
      ).toHaveBeenCalledWith(orderId, body);
    });

    it('passes the caller user id when submitting, approving and confirming the send', async () => {
      await controller.submitOutsourcingOrder(orderId, caller);
      await controller.approveOutsourcingOrder(orderId, caller);
      await controller.confirmSendOutsourcingOrder(orderId, caller);

      expect(
        outsourcingOrdersService.submitOutsourcingOrder,
      ).toHaveBeenCalledWith(orderId, 'caller-user-id');
      expect(
        outsourcingOrdersService.approveOutsourcingOrder,
      ).toHaveBeenCalledWith(orderId, 'caller-user-id');
      expect(
        outsourcingOrdersService.confirmSendOutsourcingOrder,
      ).toHaveBeenCalledWith(orderId, 'caller-user-id');
    });

    it('passes the body and the caller user id when rejecting', async () => {
      const body = { reason: 'Sai SL' } as never;

      await controller.rejectOutsourcingOrder(orderId, body, caller);

      expect(
        outsourcingOrdersService.rejectOutsourcingOrder,
      ).toHaveBeenCalledWith(orderId, body, 'caller-user-id');
    });

    it('passes only the id when cancelling', async () => {
      await controller.cancelOutsourcingOrder(orderId);

      expect(
        outsourcingOrdersService.cancelOutsourcingOrder,
      ).toHaveBeenCalledWith(orderId);
    });
  });

  describe('getOutsourceableOperations', () => {
    it('lists the operations without an access check when no operation is asked for', async () => {
      const query = { q: 'sơn' } as never;

      await controller.getOutsourceableOperations(query, caller);

      expect(operationAccess.assertCanAccess).not.toHaveBeenCalled();
      expect(
        outsourcingOrdersService.getOutsourceableOperations,
      ).toHaveBeenCalledWith(query);
    });

    it('checks that the caller is assigned the operation before listing it', async () => {
      const query = { operationId: 'operation-id' } as never;

      await controller.getOutsourceableOperations(query, caller);

      expect(operationAccess.assertCanAccess).toHaveBeenCalledWith(
        caller,
        'operation-id',
      );
      expect(
        outsourcingOrdersService.getOutsourceableOperations,
      ).toHaveBeenCalledWith(query);
    });

    it('lists nothing when the caller is not assigned the operation', async () => {
      const denied = new Error('E279');
      operationAccess.assertCanAccess.mockRejectedValue(denied);

      await expect(
        controller.getOutsourceableOperations(
          { operationId: 'operation-id' } as never,
          caller,
        ),
      ).rejects.toBe(denied);
      expect(
        outsourcingOrdersService.getOutsourceableOperations,
      ).not.toHaveBeenCalled();
    });
  });

  describe('guards', () => {
    it.each([
      ['getOutsourcingOrders', ['outsourcing:read']],
      ['getOutsourceableOperations', ['outsourcing:read']],
      ['getOutsourcingOrderSummary', ['outsourcing:read']],
      ['getOverdueOutsourcingOrders', ['outsourcing:read']],
      ['getOutsourcingOrder', ['outsourcing:read']],
      ['getOrderItems', ['outsourcing:read']],
      ['exportOutsourcingOrderPdf', ['outsourcing:read']],
      ['createOutsourcingOrder', ['outsourcing:create']],
      ['createStandaloneOutsourcingOrder', ['outsourcing:create']],
      ['updateStandaloneOutsourcingOrder', ['outsourcing:update']],
      ['updateOutsourcingOrder', ['outsourcing:update']],
      ['submitOutsourcingOrder', ['outsourcing:update']],
      ['approveOutsourcingOrder', ['outsourcing:approve']],
      ['rejectOutsourcingOrder', ['outsourcing:approve']],
      ['confirmSendOutsourcingOrder', ['outsourcing:update']],
      ['cancelOutsourcingOrder', ['outsourcing:update']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          OutsourcingOrdersController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getOutsourcingOrders',
      'getOutsourceableOperations',
      'getOutsourcingOrderSummary',
      'getOverdueOutsourcingOrders',
      'getOutsourcingOrder',
      'getOrderItems',
      'exportOutsourcingOrderPdf',
      'createOutsourcingOrder',
      'createStandaloneOutsourcingOrder',
      'updateStandaloneOutsourcingOrder',
      'updateOutsourcingOrder',
      'submitOutsourcingOrder',
      'approveOutsourcingOrder',
      'rejectOutsourcingOrder',
      'confirmSendOutsourcingOrder',
      'cancelOutsourcingOrder',
    ] as const)('keeps %s behind a JWT', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          OutsourcingOrdersController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
