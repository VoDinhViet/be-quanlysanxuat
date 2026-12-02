import { Test } from '@nestjs/testing';
import { PgDialect } from 'drizzle-orm/pg-core';

import { DRIZZLE } from '../../database/database.module';
import { OutboundOrdersSummaryService } from './outbound-orders-summary.service';

describe('OutboundOrdersSummaryService', () => {
  let service: OutboundOrdersSummaryService;
  let where: jest.Mock;
  let limit: jest.Mock;
  let pendingRows: Record<string, unknown>[];

  const paramsOfWhere = () => {
    const [condition] = where.mock.calls[0] as unknown[];
    return new PgDialect().sqlToQuery(condition as never).params;
  };

  beforeEach(async () => {
    pendingRows = [];
    limit = jest.fn(() => Promise.resolve(pendingRows));
    const orderBy = jest.fn(() => ({ limit }));
    where = jest.fn(() => ({ orderBy }));
    const innerJoin = jest.fn(() => ({ where }));
    const from = jest.fn(() => ({ innerJoin }));
    const mockDb = { select: jest.fn(() => ({ from })) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutboundOrdersSummaryService,
        { provide: DRIZZLE, useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(OutboundOrdersSummaryService);
  });

  it('selects PENDING_DELIVERY documents due within the default window', async () => {
    await service.getPendingDeliveryOutboundOrders({});

    expect(paramsOfWhere()).toEqual(['PENDING_DELIVERY', 7]);
  });

  it('uses the requested window, including zero', async () => {
    await service.getPendingDeliveryOutboundOrders({ daysAhead: 0 });

    expect(paramsOfWhere()).toEqual(['PENDING_DELIVERY', 0]);
  });

  it('limits to 20 documents by default and to the requested limit otherwise', async () => {
    await service.getPendingDeliveryOutboundOrders({});
    await service.getPendingDeliveryOutboundOrders({ limit: 5 });

    expect(limit).toHaveBeenNthCalledWith(1, 20);
    expect(limit).toHaveBeenNthCalledWith(2, 5);
  });

  it('returns only the exposed fields of each document', async () => {
    pendingRows = [
      {
        id: 'outbound-order-id',
        code: 'DO-261130-001',
        customerName: 'Khách A',
        fulfillmentDate: '2026-12-03',
        daysRemaining: 3,
        internalOnly: 'must not leak',
      },
    ];

    const pending = await service.getPendingDeliveryOutboundOrders({});

    expect(pending).toEqual([
      {
        id: 'outbound-order-id',
        code: 'DO-261130-001',
        customerName: 'Khách A',
        fulfillmentDate: '2026-12-03',
        daysRemaining: 3,
      },
    ]);
  });
});
