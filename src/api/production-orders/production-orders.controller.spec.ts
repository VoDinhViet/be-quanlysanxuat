import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { ProductionOrdersSummaryService } from './production-orders-summary.service.js';
import { ProductionOrdersController } from './production-orders.controller.js';
import { ProductionOrdersService } from './production-orders.service.js';

// `ProductionOrdersService` kéo theo `ProductionJobsService`, `PdfRendererService` và puppeteer
// (chỉ có bản ESM).
vi.mock('./production-orders.service.js', () => ({
  ProductionOrdersService: class {},
}));

describe('ProductionOrdersController', () => {
  let controller: ProductionOrdersController;
  let productionOrdersService: Record<string, Mock>;
  let summaryService: Record<string, Mock>;
  const caller = { sub: 'credential-id', userId: 'caller-user-id' } as never;
  const productionOrdersId = 'production-order-id';

  beforeEach(async () => {
    productionOrdersService = {
      getProductionOrders: vi.fn(),
      exportProductionOrders: vi.fn(),
      getProductionOrdersById: vi.fn(),
      updateProductionOrder: vi.fn(),
      updateProductionOrderNote: vi.fn(),
      updateProductionOrderSignedFile: vi.fn(),
      getProductionOrderLogs: vi.fn(),
      approveProductionOrder: vi.fn(),
    };
    summaryService = {
      getOpenProductionOrders: vi.fn(),
      getProductionOrderStatusStats: vi.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [ProductionOrdersController],
      providers: [
        { provide: ProductionOrdersService, useValue: productionOrdersService },
        { provide: ProductionOrdersSummaryService, useValue: summaryService },
      ],
    }).compile();
    controller = moduleRef.get(ProductionOrdersController);
  });

  describe('forwarding to the services', () => {
    it('passes the query of the list and export routes unchanged', async () => {
      const query = { q: 'LSX' } as never;

      await controller.getProductionOrders(query);
      await controller.exportProductionOrders(query);

      expect(productionOrdersService.getProductionOrders).toHaveBeenCalledWith(
        query,
      );
      expect(
        productionOrdersService.exportProductionOrders,
      ).toHaveBeenCalledWith(query);
    });

    it('sends the open list and status stats to the summary service', async () => {
      const query = { limit: 5 } as never;

      await controller.getOpenProductionOrders(query);
      await controller.getProductionOrderStatusStats(query);

      expect(summaryService.getOpenProductionOrders).toHaveBeenCalledWith(
        query,
      );
      expect(summaryService.getProductionOrderStatusStats).toHaveBeenCalledWith(
        query,
      );
    });

    it('passes the LSX id to the detail and logs routes', async () => {
      const query = { limit: 10 } as never;

      await controller.getProductionOrdersById(productionOrdersId);
      await controller.getProductionOrderLogs(productionOrdersId, query);

      expect(
        productionOrdersService.getProductionOrdersById,
      ).toHaveBeenCalledWith(productionOrdersId);
      expect(
        productionOrdersService.getProductionOrderLogs,
      ).toHaveBeenCalledWith(productionOrdersId, query);
    });

    it('passes the caller users.id, not the credential id, to the write routes', async () => {
      const body = { items: [] } as never;

      await controller.updateProductionOrder(productionOrdersId, body, caller);
      await controller.updateProductionOrderNote(
        productionOrdersId,
        body,
        caller,
      );
      await controller.updateProductionOrderSignedFile(
        productionOrdersId,
        body,
        caller,
      );
      await controller.approveProductionOrder(productionOrdersId, caller);

      expect(
        productionOrdersService.updateProductionOrder,
      ).toHaveBeenCalledWith(productionOrdersId, body, 'caller-user-id');
      expect(
        productionOrdersService.updateProductionOrderNote,
      ).toHaveBeenCalledWith(productionOrdersId, body, 'caller-user-id');
      expect(
        productionOrdersService.updateProductionOrderSignedFile,
      ).toHaveBeenCalledWith(productionOrdersId, body, 'caller-user-id');
      expect(
        productionOrdersService.approveProductionOrder,
      ).toHaveBeenCalledWith(productionOrdersId, 'caller-user-id');
    });
  });

  describe('permissions', () => {
    it.each([
      ['getProductionOrders', ['production:read']],
      ['exportProductionOrders', ['production:read']],
      ['getOpenProductionOrders', ['production:read']],
      ['getProductionOrderStatusStats', ['production:read']],
      ['getProductionOrdersById', ['production:read']],
      ['getProductionOrderLogs', ['production:read']],
      ['updateProductionOrder', ['production:update']],
      ['updateProductionOrderNote', ['production:update']],
      ['updateProductionOrderSignedFile', ['production:update']],
      ['approveProductionOrder', ['production:approve']],
    ] as const)('guards %s with %j', (handler, permissions) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          ProductionOrdersController.prototype[handler],
        ),
      ).toEqual(permissions);
    });

    it.each([
      'getProductionOrders',
      'exportProductionOrders',
      'getOpenProductionOrders',
      'getProductionOrderStatusStats',
      'getProductionOrdersById',
      'getProductionOrderLogs',
      'updateProductionOrder',
      'updateProductionOrderNote',
      'updateProductionOrderSignedFile',
      'approveProductionOrder',
    ] as const)('keeps %s behind login (not @Public)', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          ProductionOrdersController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
