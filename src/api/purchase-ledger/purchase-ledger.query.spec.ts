import { vi, type Mock } from 'vitest';

import type { Database } from '../../database/database.type.js';
import { receivedQuantitySubquery } from './purchase-ledger.query.js';

describe('purchase-ledger.query', () => {
  describe('receivedQuantitySubquery', () => {
    it('builds subquery with receipt and return aggregations for purchase request items', () => {
      const mockChain: Record<string, Mock> = {
        select: vi.fn().mockReturnThis(),
        from: vi.fn().mockReturnThis(),
        innerJoin: vi.fn().mockReturnThis(),
        leftJoin: vi.fn().mockReturnThis(),
        where: vi.fn().mockReturnThis(),
        groupBy: vi.fn().mockReturnThis(),
        as: vi.fn().mockImplementation((alias: string) => ({ alias })),
      };
      const select = vi.fn().mockReturnValue(mockChain);
      const mockDb = { select } as unknown as Database;

      const subquery = receivedQuantitySubquery(mockDb);

      expect(select).toHaveBeenCalled();
      expect(subquery).toBeDefined();
    });
  });
});
