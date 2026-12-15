import { vi } from 'vitest';

import { chainable } from '../../test-utils/chainable-mock.js';
import { getReceivedQuantityByOrderItemIds } from './outsourcing-receipts.query.js';

describe('getReceivedQuantityByOrderItemIds', () => {
  // Hàm đọc song song hai truy vấn: SL nhận trước, SL đã trả NCC sau.
  const dbReading = (
    receivedLines: { outsourcingOrderItemId: string; received: number }[],
    returnedLines: { outsourcingOrderItemId: string; returned: number }[],
  ) => ({
    select: vi
      .fn()
      .mockReturnValueOnce(chainable(receivedLines))
      .mockReturnValueOnce(chainable(returnedLines)),
  });

  it('answers an empty map without querying when there is no line', async () => {
    const db = { select: vi.fn() };

    expect(await getReceivedQuantityByOrderItemIds(db as never, [])).toEqual(
      new Map(),
    );
    expect(db.select).not.toHaveBeenCalled();
  });

  it('answers what was received per source line when nothing was returned', async () => {
    const db = dbReading(
      [
        { outsourcingOrderItemId: 'order-item-1', received: 6 },
        { outsourcingOrderItemId: 'order-item-2', received: 2 },
      ],
      [],
    );

    const receivedByOrderItemId = await getReceivedQuantityByOrderItemIds(
      db as never,
      ['order-item-1', 'order-item-2'],
    );

    expect(receivedByOrderItemId).toEqual(
      new Map([
        ['order-item-1', 6],
        ['order-item-2', 2],
      ]),
    );
  });

  it('subtracts the quantity returned to the supplier line by line', async () => {
    const db = dbReading(
      [
        { outsourcingOrderItemId: 'order-item-1', received: 6 },
        { outsourcingOrderItemId: 'order-item-2', received: 5 },
      ],
      [{ outsourcingOrderItemId: 'order-item-1', returned: 2.5 }],
    );

    const receivedByOrderItemId = await getReceivedQuantityByOrderItemIds(
      db as never,
      ['order-item-1', 'order-item-2'],
    );

    expect(receivedByOrderItemId.get('order-item-1')).toBe(3.5);
    expect(receivedByOrderItemId.get('order-item-2')).toBe(5);
  });

  it('floors at zero when more was returned than received', async () => {
    const db = dbReading(
      [{ outsourcingOrderItemId: 'order-item-1', received: 2 }],
      [{ outsourcingOrderItemId: 'order-item-1', returned: 5 }],
    );

    const receivedByOrderItemId = await getReceivedQuantityByOrderItemIds(
      db as never,
      ['order-item-1'],
    );

    expect(receivedByOrderItemId.get('order-item-1')).toBe(0);
  });

  it('has no entry for a line nothing was received on', async () => {
    const db = dbReading(
      [],
      [{ outsourcingOrderItemId: 'order-item-1', returned: 1 }],
    );

    const receivedByOrderItemId = await getReceivedQuantityByOrderItemIds(
      db as never,
      ['order-item-1'],
    );

    expect(receivedByOrderItemId.has('order-item-1')).toBe(false);
  });
});
