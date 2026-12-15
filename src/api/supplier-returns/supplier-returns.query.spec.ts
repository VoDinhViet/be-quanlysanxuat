import { PgDialect } from 'drizzle-orm/pg-core';
import { vi, type Mock } from 'vitest';

import { InventoryDocumentStatus } from '../../database/schemas/index.js';
import { chainableMock } from '../../test-utils/chainable-mock.js';
import { getReturnedQuantityByReceiptItemId } from './supplier-returns.query.js';

describe('getReturnedQuantityByReceiptItemId', () => {
  const receiptId = 'receipt-id';
  let where: Mock;

  const dbReturning = (returnedLines: unknown[]) => {
    where = chainableMock(returnedLines);
    return {
      select: vi.fn(() => ({ from: vi.fn(() => ({ where })) })),
    } as never;
  };

  it('maps each receipt line id to the quantity returned on it', async () => {
    const returnedQuantityByReceiptItemId =
      await getReturnedQuantityByReceiptItemId(
        dbReturning([
          { inventoryReceiptItemId: 'line-1', returned: 4 },
          { inventoryReceiptItemId: 'line-2', returned: 2.5 },
        ]),
        receiptId,
      );

    expect(returnedQuantityByReceiptItemId).toEqual(
      new Map([
        ['line-1', 4],
        ['line-2', 2.5],
      ]),
    );
  });

  it('drops a returned line that carries no receipt line id', async () => {
    const returnedQuantityByReceiptItemId =
      await getReturnedQuantityByReceiptItemId(
        dbReturning([
          { inventoryReceiptItemId: null, returned: 9 },
          { inventoryReceiptItemId: 'line-1', returned: 1 },
        ]),
        receiptId,
      );

    expect([...returnedQuantityByReceiptItemId.keys()]).toEqual(['line-1']);
  });

  it('returns an empty map when nothing was returned', async () => {
    expect(
      await getReturnedQuantityByReceiptItemId(dbReturning([]), receiptId),
    ).toEqual(new Map());
  });

  it('counts only POSTED returns of the given receipt', async () => {
    await getReturnedQuantityByReceiptItemId(dbReturning([]), receiptId);

    const [condition] = where.mock.calls[0] as unknown[];
    expect(new PgDialect().sqlToQuery(condition as never).params).toEqual([
      receiptId,
      InventoryDocumentStatus.POSTED,
    ]);
  });
});
