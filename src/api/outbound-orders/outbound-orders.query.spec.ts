import { PgDialect } from 'drizzle-orm/pg-core';

import { chainable, chainableMock } from '../../test-utils/chainable-mock';
import { orders, OrderStatus } from '../../database/schemas';
import {
  closeOrdersIfFullyDelivered,
  getOutboundHeldQuantities,
  outboundOrderLineMatchExists,
} from './outbound-orders.query';

describe('outbound-orders.query', () => {
  describe('getOutboundHeldQuantities', () => {
    it('returns an empty map without querying when there is no item', async () => {
      const db = { select: jest.fn() };

      const held = await getOutboundHeldQuantities(db as never, {
        itemIds: [],
      });

      expect(held.size).toBe(0);
      expect(db.select).not.toHaveBeenCalled();
    });

    it('maps the held quantity of each item by item id', async () => {
      const db = {
        select: chainableMock([
          { itemId: 'item-1', heldQuantity: 7 },
          { itemId: 'item-2', heldQuantity: 2.5 },
        ]),
      };

      const held = await getOutboundHeldQuantities(db as never, {
        itemIds: ['item-1', 'item-2', 'item-3'],
        excludeOutboundOrderId: 'outbound-order-id',
      });

      expect(held).toEqual(
        new Map([
          ['item-1', 7],
          ['item-2', 2.5],
        ]),
      );
      expect(held.get('item-3')).toBeUndefined();
    });
  });

  describe('outboundOrderLineMatchExists', () => {
    it('returns no condition without a line criterion, so the list is not narrowed', () => {
      const db = { select: jest.fn() };

      expect(outboundOrderLineMatchExists(db as never, {})).toBeUndefined();
      expect(db.select).not.toHaveBeenCalled();
    });
  });

  describe('closeOrdersIfFullyDelivered', () => {
    let tx: {
      selectDistinct: jest.Mock;
      select: jest.Mock;
      update: jest.Mock;
    };
    let updatedValues: jest.Mock;
    let updatedWhere: jest.Mock;

    // `tx.select` lần đầu dựng subquery "đã xuất", các lần sau đọc dòng của từng đơn theo thứ tự.
    const setup = (affectedOrderIds: string[], ...orderLines: unknown[][]) => {
      updatedWhere = jest.fn();
      updatedValues = jest.fn(() => ({ where: updatedWhere }));
      tx = {
        selectDistinct: chainableMock(
          affectedOrderIds.map((orderId) => ({ orderId })),
        ),
        select: jest.fn(),
        update: jest.fn(() => ({ set: updatedValues })),
      };
      tx.select.mockReturnValueOnce(chainable([]));
      for (const lines of orderLines) {
        tx.select.mockReturnValueOnce(chainable(lines));
      }
    };

    it('completes an order whose every line is delivered in full', async () => {
      setup(
        ['order-1'],
        [
          { targetQuantity: 10, issuedQty: 10 },
          { targetQuantity: 4, issuedQty: 4 },
        ],
      );

      await closeOrdersIfFullyDelivered(tx as never, ['order-item-1']);

      expect(tx.update).toHaveBeenCalledWith(orders);
      expect(updatedValues).toHaveBeenCalledWith({
        status: OrderStatus.COMPLETED,
      });
    });

    it('completes an order delivered above the ordered quantity', async () => {
      setup(['order-1'], [{ targetQuantity: 10, issuedQty: 12 }]);

      await closeOrdersIfFullyDelivered(tx as never, ['order-item-1']);

      expect(updatedValues).toHaveBeenCalledTimes(1);
    });

    it('leaves an order alone while one line is still short', async () => {
      setup(
        ['order-1'],
        [
          { targetQuantity: 10, issuedQty: 10 },
          { targetQuantity: 4, issuedQty: 3 },
        ],
      );

      await closeOrdersIfFullyDelivered(tx as never, ['order-item-1']);

      expect(tx.update).not.toHaveBeenCalled();
    });

    it('counts a line that was never delivered as zero', async () => {
      setup(
        ['order-1'],
        [
          { targetQuantity: 10, issuedQty: 10 },
          { targetQuantity: 4, issuedQty: null },
        ],
      );

      await closeOrdersIfFullyDelivered(tx as never, ['order-item-1']);

      expect(tx.update).not.toHaveBeenCalled();
    });

    it('judges each order a delivery touches on its own', async () => {
      setup(
        ['order-done', 'order-short'],
        [{ targetQuantity: 3, issuedQty: 3 }],
        [{ targetQuantity: 3, issuedQty: 1 }],
      );

      await closeOrdersIfFullyDelivered(tx as never, [
        'order-item-1',
        'order-item-2',
      ]);

      expect(tx.update).toHaveBeenCalledTimes(1);
      expect(tx.select).toHaveBeenCalledTimes(3);
      const [condition] = updatedWhere.mock.calls[0] as unknown[];
      const { params } = new PgDialect().sqlToQuery(condition as never);
      expect(params).toContain('order-done');
      expect(params).not.toContain('order-short');
    });

    it('does nothing when the delivery touched no order', async () => {
      setup([]);

      await closeOrdersIfFullyDelivered(tx as never, []);

      expect(tx.update).not.toHaveBeenCalled();
    });
  });
});
