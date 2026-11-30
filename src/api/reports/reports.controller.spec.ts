// Nạp `ItemRefResDto` trước để tránh vòng import giữa các DTO của item.
import '../items/dto/item-ref.res.dto';
import { Test } from '@nestjs/testing';

import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

// `ReportsService` kéo theo puppeteer (chỉ có bản ESM) nên jest không nạp được.
jest.mock('./reports.service', () => ({ ReportsService: class {} }));

describe('ReportsController', () => {
  let controller: ReportsController;
  let reportsService: Record<string, jest.Mock>;
  const caller = { userId: 'caller-user-id', sub: 'credential-id' } as never;

  beforeEach(async () => {
    reportsService = {
      getStats: jest.fn(),
      getAlerts: jest.fn(),
      getJobDueDate: jest.fn(),
      getOutsourcingOrderDueDate: jest.fn(),
      getQcPassRate: jest.fn(),
      getProductionProgress: jest.fn(),
      getPendingApprovals: jest.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [ReportsController],
      providers: [{ provide: ReportsService, useValue: reportsService }],
    }).compile();
    controller = moduleRef.get(ReportsController);
  });

  describe('forwarding to the service', () => {
    it('sends the date range of the stats query as is and returns the service answer', async () => {
      const query = { startDate: new Date('2026-03-01') } as never;
      reportsService.getStats.mockResolvedValue({ runningOrders: 1 });

      await expect(controller.getStats(query)).resolves.toEqual({
        runningOrders: 1,
      });

      expect(reportsService.getStats).toHaveBeenCalledWith(query);
    });

    it('sends the date range of the production progress query as is', async () => {
      const query = { endDate: new Date('2026-03-01') } as never;

      await controller.getProductionProgress(query);

      expect(reportsService.getProductionProgress).toHaveBeenCalledWith(query);
    });

    it.each([
      ['getAlerts'],
      ['getJobDueDate'],
      ['getOutsourcingOrderDueDate'],
      ['getQcPassRate'],
    ] as const)('calls %s without arguments', async (handler) => {
      await controller[handler]();

      expect(reportsService[handler]).toHaveBeenCalledWith();
    });

    it('sends the whole JWT payload (credential id and user id) to the pending approvals count', async () => {
      await controller.getPendingApprovals(caller);

      expect(reportsService.getPendingApprovals).toHaveBeenCalledWith(caller);
    });
  });

  describe('permissions', () => {
    it.each([
      'getStats',
      'getAlerts',
      'getJobDueDate',
      'getOutsourcingOrderDueDate',
      'getQcPassRate',
      'getProductionProgress',
    ] as const)('%s requires reports:read', (handler) => {
      expect(
        Reflect.getMetadata(
          PERMISSIONS_KEY,
          ReportsController.prototype[handler],
        ),
      ).toEqual(['reports:read']);
    });

    it.each(['getPendingApprovals'] as const)(
      '%s needs only a JWT: no permission and not public',
      (handler) => {
        const route = ReportsController.prototype[handler];

        expect(Reflect.getMetadata(PERMISSIONS_KEY, route)).toBeUndefined();
        expect(Reflect.getMetadata(IS_PUBLIC_KEY, route)).toBeUndefined();
      },
    );

    it.each([
      'getStats',
      'getAlerts',
      'getJobDueDate',
      'getOutsourcingOrderDueDate',
      'getQcPassRate',
      'getProductionProgress',
      'getPendingApprovals',
    ] as const)('%s is not public', (handler) => {
      expect(
        Reflect.getMetadata(
          IS_PUBLIC_KEY,
          ReportsController.prototype[handler],
        ),
      ).toBeUndefined();
    });
  });
});
