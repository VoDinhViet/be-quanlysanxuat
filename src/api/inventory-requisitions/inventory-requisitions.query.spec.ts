import { chainableMock } from '../../test-utils/chainable-mock.js';
import {
  getIssuedQuantities,
  getReservedQuantities,
} from './inventory-requisitions.query.js';

// Chỉ phần dựng `Map` và đường thoát sớm; việc cộng theo trạng thái phiếu nằm trong SQL nên cần DB.
describe('inventory-requisitions.query', () => {
  const steelId = 'item-steel';
  const boltId = 'item-bolt';

  describe('getReservedQuantities', () => {
    it('answers an empty map without querying when there are no items', async () => {
      const db = { select: chainableMock([]) };

      const reservedByItemId = await getReservedQuantities(db as never, {
        itemIds: [],
      });

      expect(reservedByItemId.size).toBe(0);
      expect(db.select).not.toHaveBeenCalled();
    });

    it('maps the held quantity of each item by its id', async () => {
      const db = {
        select: chainableMock([
          { itemId: steelId, reservedQuantity: 6 },
          { itemId: boltId, reservedQuantity: 2.5 },
        ]),
      };

      const reservedByItemId = await getReservedQuantities(db as never, {
        itemIds: [steelId, boltId],
      });

      expect(reservedByItemId).toEqual(
        new Map([
          [steelId, 6],
          [boltId, 2.5],
        ]),
      );
    });

    it('leaves an item nobody holds out of the map', async () => {
      const db = { select: chainableMock([]) };

      const reservedByItemId = await getReservedQuantities(db as never, {
        itemIds: [steelId],
      });

      expect(reservedByItemId.has(steelId)).toBe(false);
    });
  });

  describe('getIssuedQuantities', () => {
    it('answers an empty map without querying when there are no items', async () => {
      const db = { select: chainableMock([]) };

      const issuedByItemId = await getIssuedQuantities(db as never, {
        productionJobId: 'job-id',
        itemIds: [],
      });

      expect(issuedByItemId.size).toBe(0);
      expect(db.select).not.toHaveBeenCalled();
    });

    it('maps the issued quantity of each item by its id', async () => {
      const db = {
        select: chainableMock([{ itemId: steelId, issuedQuantity: 7 }]),
      };

      const issuedByItemId = await getIssuedQuantities(db as never, {
        productionJobId: 'job-id',
        itemIds: [steelId],
      });

      expect(issuedByItemId).toEqual(new Map([[steelId, 7]]));
    });
  });
});
