import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { vi, type Mock } from 'vitest';

import { chainable } from '../../test-utils/chainable-mock.js';
import { PurchaseRequestsSummaryService } from './purchase-requests-summary.service.js';

describe('PurchaseRequestsSummaryService', () => {
  let service: PurchaseRequestsSummaryService;
  let limit: Mock;
  let mockDb: { select: Mock };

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
    limit = vi.fn(() => Promise.resolve(stuckPurchaseRequests));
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
      mainQuery[step] = vi.fn(() => mainQuery);
    }
    mainQuery.limit = limit;
    mockDb = {
      select: vi
        .fn()
        .mockReturnValueOnce(orderedSubquery)
        .mockReturnValueOnce(mainQuery),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseRequestsSummaryService,
        { provide: getDrizzleToken(), useValue: mockDb },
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
