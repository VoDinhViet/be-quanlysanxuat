import { vi } from 'vitest';

import { chainableMock } from '../../test-utils/chainable-mock.js';
import {
  getInventoryBalancesForUpdate,
  getOnHandQuantityByItemId,
} from './item-stock.query.js';

describe('item-stock.query', () => {
  describe('getInventoryBalancesForUpdate', () => {
    it('returns nothing without querying when there is no item', async () => {
      const tx = { select: vi.fn() };

      expect(await getInventoryBalancesForUpdate(tx as never, [])).toEqual([]);
      expect(tx.select).not.toHaveBeenCalled();
    });

    it('returns the locked balances of the items', async () => {
      const tx = {
        select: chainableMock([{ itemId: 'item-1', quantity: 4 }]),
      };

      expect(
        await getInventoryBalancesForUpdate(tx as never, ['item-1', 'item-2']),
      ).toEqual([{ itemId: 'item-1', quantity: 4 }]);
    });
  });

  describe('getOnHandQuantityByItemId', () => {
    it('returns an empty map without querying when there is no item', async () => {
      const db = { select: vi.fn() };

      const onHandByItemId = await getOnHandQuantityByItemId(db as never, []);

      expect(onHandByItemId.size).toBe(0);
      expect(db.select).not.toHaveBeenCalled();
    });

    it('maps the on-hand quantity by item id and leaves out items without a balance', async () => {
      const db = {
        select: chainableMock([{ itemId: 'item-1', onHand: 7.5 }]),
      };

      const onHandByItemId = await getOnHandQuantityByItemId(db as never, [
        'item-1',
        'item-2',
      ]);

      expect(onHandByItemId).toEqual(new Map([['item-1', 7.5]]));
      expect(onHandByItemId.has('item-2')).toBe(false);
    });
  });
});
