import { Test } from '@nestjs/testing';

import { DRIZZLE } from '../../database/database.module';
import { chainable } from '../../test-utils/chainable-mock';
import { PurchaseRequestsSummaryService } from './purchase-requests-summary.service';

describe('PurchaseRequestsSummaryService', () => {
  let service: PurchaseRequestsSummaryService;
  let limit: jest.Mock;
  let mockDb: { select: jest.Mock };

  beforeEach(async () => {
    const stuckPurchaseRequests = [
      {
        id: 'purchase-request-id',
        code: 'PR-00001',
        neededDate: '2026-12-01',
        daysOverdue: 3,
        unorderedLineCount: 2,
        unorderedQuantity: 15,
      },
    ];
    limit = jest.fn(() => Promise.resolve(stuckPurchaseRequests));
    // Chuỗi của truy vấn chính kết thúc ở `.limit()`; truy vấn con `ordered` chỉ cần `.as()`.
    const orderedSubquery: unknown = chainable([]);
    const mainQuery: Record<string, unknown> = {};
    for (const step of [
      'from',
      'innerJoin',
      'leftJoin',
      'where',
      'groupBy',
      'orderBy',
    ]) {
      mainQuery[step] = jest.fn(() => mainQuery);
    }
    mainQuery.limit = limit;
    mockDb = {
      select: jest
        .fn()
        .mockReturnValueOnce(orderedSubquery)
        .mockReturnValueOnce(mainQuery),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseRequestsSummaryService,
        { provide: DRIZZLE, useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(PurchaseRequestsSummaryService);
  });

  it('limits to 20 rows by default', async () => {
    await service.getStuckPurchaseRequests({});

    expect(limit).toHaveBeenCalledWith(20);
  });

  it('passes the requested limit through', async () => {
    await service.getStuckPurchaseRequests({ limit: 5 });

    expect(limit).toHaveBeenCalledWith(5);
  });
});
