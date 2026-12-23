import { vi } from 'vitest';

import { chainable } from '../../test-utils/chainable-mock.js';
import { getReceivedQuantityByOrderItemIds } from './outsourcing-received-quantity.query.js';

describe('getReceivedQuantityByOrderItemIds', () => {
  const dbReading = (
    receivedOrderLines: { outsourcingOrderItemId: string; quantity: number }[],
  ) => ({ select: vi.fn((): unknown => chainable(receivedOrderLines)) });

  it('answers an empty map without querying when there is no line', async () => {
    const db = { select: vi.fn() };

    expect(await getReceivedQuantityByOrderItemIds(db as never, [])).toEqual(
      new Map(),
    );
    expect(db.select).not.toHaveBeenCalled();
  });

  it('answers what was received per order line, a fully returned line included', async () => {
    const db = dbReading([
      { outsourcingOrderItemId: 'order-item-1', quantity: 6 },
      { outsourcingOrderItemId: 'order-item-2', quantity: 0 },
    ]);

    expect(
      await getReceivedQuantityByOrderItemIds(db as never, [
        'order-item-1',
        'order-item-2',
      ]),
    ).toEqual(
      new Map([
        ['order-item-1', 6],
        ['order-item-2', 0],
      ]),
    );
  });

  it('has no entry for a line nothing was received on', async () => {
    const receivedByOrderItemId = await getReceivedQuantityByOrderItemIds(
      dbReading([]) as never,
      ['order-item-1'],
    );

    expect(receivedByOrderItemId.has('order-item-1')).toBe(false);
  });
});
