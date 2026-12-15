import { vi, type Mock } from 'vitest';

import type { Database } from '../../database/database.type.js';
import { InventoryDocumentStatus } from '../../database/schemas/index.js';
import {
  getReceivedQuantityByPurchaseOrderItemId,
  orderReceivedQuantitySubquery,
} from './purchase-orders.query.js';

describe('purchase-orders.query', () => {
  describe('orderReceivedQuantitySubquery', () => {
    it('builds subquery with receipt and return aggregations', () => {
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

      const subquery = orderReceivedQuantitySubquery(mockDb);

      expect(select).toHaveBeenCalled();
      expect(subquery).toBeDefined();
    });
  });
  describe('getReceivedQuantityByPurchaseOrderItemId', () => {
    it('returns empty Map when purchaseOrderItemIds is empty', async () => {
      const select = vi.fn();
      const mockDb = { select } as unknown as Database;

      const result = await getReceivedQuantityByPurchaseOrderItemId(mockDb, {
        purchaseOrderItemIds: [],
        statuses: [InventoryDocumentStatus.POSTED],
      });

      expect(result.size).toBe(0);
      expect(select).not.toHaveBeenCalled();
    });

    it('deducts returned quantity from received quantity for each purchase order item', async () => {
      const receivedRows = [
        { purchaseOrderItemId: 'poi-1', received: 100 },
        { purchaseOrderItemId: 'poi-2', received: 50 },
      ];
      const returnedRows = [{ purchaseOrderItemId: 'poi-1', returned: 30 }];

      let callCount = 0;
      const select = vi.fn().mockImplementation(() => {
        callCount++;
        const currentCall = callCount;
        return {
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                groupBy: vi.fn().mockImplementation(() => {
                  if (currentCall === 1) {
                    return Promise.resolve(receivedRows);
                  }
                  return Promise.resolve(returnedRows);
                }),
              }),
            }),
          }),
        };
      });
      const mockDb = { select } as unknown as Database;

      const result = await getReceivedQuantityByPurchaseOrderItemId(mockDb, {
        purchaseOrderItemIds: ['poi-1', 'poi-2'],
        statuses: [InventoryDocumentStatus.POSTED],
      });

      // poi-1: 100 received - 30 returned = 70 net
      expect(result.get('poi-1')).toBe(70);
      // poi-2: 50 received - 0 returned = 50 net
      expect(result.get('poi-2')).toBe(50);
    });

    it('clamps net received quantity to 0 if returned exceeds received', async () => {
      const receivedRows = [{ purchaseOrderItemId: 'poi-1', received: 20 }];
      const returnedRows = [{ purchaseOrderItemId: 'poi-1', returned: 30 }];

      let callCount = 0;
      const select = vi.fn().mockImplementation(() => {
        callCount++;
        const currentCall = callCount;
        return {
          from: vi.fn().mockReturnValue({
            innerJoin: vi.fn().mockReturnValue({
              where: vi.fn().mockReturnValue({
                groupBy: vi.fn().mockImplementation(() => {
                  if (currentCall === 1) {
                    return Promise.resolve(receivedRows);
                  }
                  return Promise.resolve(returnedRows);
                }),
              }),
            }),
          }),
        };
      });
      const mockDb = { select } as unknown as Database;

      const result = await getReceivedQuantityByPurchaseOrderItemId(mockDb, {
        purchaseOrderItemIds: ['poi-1'],
        statuses: [InventoryDocumentStatus.POSTED],
      });

      expect(result.get('poi-1')).toBe(0);
    });
  });
});
