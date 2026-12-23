import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  inventoryBalances,
  InventoryReferenceType,
  inventoryTransactions,
  InventoryTransactionType,
  StockQualityStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { InventoryPostingService } from './inventory-posting.service.js';

const receiptId = 'receipt-id';
const userId = 'user-id';
const transactionDate = new Date('2026-11-30T00:00:00.000Z');
const context = {
  referenceType: InventoryReferenceType.INVENTORY_RECEIPT,
  referenceId: receiptId,
  transactionDate,
  createdBy: userId,
};

describe('InventoryPostingService', () => {
  let service: InventoryPostingService;
  let tx: {
    select: Mock;
    insert: Mock;
    update: Mock;
    query: { inventoryTransactions: { findMany: Mock } };
  };
  let insertValues: Mock;
  let setBalance: Mock;

  const lockBalances = (
    ...balances: {
      itemId: string;
      quantity: number;
      qualityStatus?: StockQualityStatus;
    }[]
  ) => {
    tx.select.mockReturnValueOnce(
      chainable(
        balances.map((balance) => ({
          qualityStatus: StockQualityStatus.OK,
          ...balance,
        })),
      ),
    );
  };
  const errorOf = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (error) {
      const exception = error as AppException;
      return {
        status: exception.getStatus(),
        errorCode: (exception.getResponse() as { errorCode?: string })
          .errorCode,
      };
    }
    throw new Error('expected the call to throw');
  };
  const insertedTransactions = () =>
    (insertValues.mock.calls as unknown[][])
      .filter((_call, position) => {
        const [table] = tx.insert.mock.calls[position] as unknown[];
        return table === inventoryTransactions;
      })
      .flatMap((call) => call[0] as unknown[]);
  const decreasedQuantities = () =>
    (setBalance.mock.calls as unknown[][]).map(
      ([values]) =>
        new PgDialect().sqlToQuery((values as { quantity: SQL }).quantity)
          .params[0] as number,
    );
  const upsertedBalances = () =>
    (insertValues.mock.calls as unknown[][])
      .filter((_call, position) => {
        const [table] = tx.insert.mock.calls[position] as unknown[];
        return table === inventoryBalances;
      })
      .flatMap((call) => call[0] as unknown[]);

  beforeEach(async () => {
    insertValues = vi.fn(() => ({
      onConflictDoUpdate: vi.fn().mockResolvedValue(undefined),
      then: (resolve: (value: undefined) => void) => resolve(undefined),
    }));
    setBalance = vi.fn(() => ({ where: vi.fn().mockResolvedValue(undefined) }));
    tx = {
      select: vi.fn(),
      insert: vi.fn(() => ({ values: insertValues })),
      update: vi.fn(() => ({ set: setBalance })),
      query: { inventoryTransactions: { findMany: vi.fn() } },
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryPostingService,
        { provide: getDrizzleToken(), useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(InventoryPostingService);
  });

  describe('postDocument', () => {
    it('adds a positive line to the locked balance and appends a ledger entry with the same sign', async () => {
      lockBalances({ itemId: 'item-1', quantity: 10 });

      await service.postDocument(tx as never, {
        ...context,
        lines: [
          {
            itemId: 'item-1',
            signedQuantity: 4,
            type: InventoryTransactionType.RECEIPT,
          },
        ],
      });

      expect(upsertedBalances()).toEqual([
        { itemId: 'item-1', qualityStatus: StockQualityStatus.OK, quantity: 4 },
      ]);
      expect(insertedTransactions()).toEqual([
        {
          itemId: 'item-1',
          qualityStatus: StockQualityStatus.OK,
          type: InventoryTransactionType.RECEIPT,
          quantity: 4,
          referenceType: InventoryReferenceType.INVENTORY_RECEIPT,
          referenceId: receiptId,
          orderItemId: undefined,
          transactionDate,
          createdBy: userId,
        },
      ]);
    });

    it('subtracts a negative line and keeps the order item of the line in the ledger', async () => {
      lockBalances({ itemId: 'item-1', quantity: 10 });

      await service.postDocument(tx as never, {
        ...context,
        referenceType: InventoryReferenceType.INVENTORY_ISSUE,
        lines: [
          {
            itemId: 'item-1',
            signedQuantity: -6,
            type: InventoryTransactionType.ISSUE,
            orderItemId: 'order-item-1',
          },
        ],
      });

      expect(upsertedBalances()).toEqual([]);
      expect(decreasedQuantities()).toEqual([-6]);
      expect(insertedTransactions()).toEqual([
        expect.objectContaining({
          type: InventoryTransactionType.ISSUE,
          quantity: -6,
          referenceType: InventoryReferenceType.INVENTORY_ISSUE,
          orderItemId: 'order-item-1',
        }),
      ]);
    });

    it('allows a line to take the balance to exactly zero', async () => {
      lockBalances({ itemId: 'item-1', quantity: 6 });

      await service.postDocument(tx as never, {
        ...context,
        lines: [
          {
            itemId: 'item-1',
            signedQuantity: -6,
            type: InventoryTransactionType.ISSUE,
          },
        ],
      });

      expect(decreasedQuantities()).toEqual([-6]);
    });

    it('creates the balance row when an item has never had stock', async () => {
      lockBalances();

      await service.postDocument(tx as never, {
        ...context,
        lines: [
          {
            itemId: 'item-new',
            signedQuantity: 3,
            type: InventoryTransactionType.PRODUCTION_IN,
          },
        ],
      });

      expect(upsertedBalances()).toEqual([
        {
          itemId: 'item-new',
          qualityStatus: StockQualityStatus.OK,
          quantity: 3,
        },
      ]);
      expect(insertedTransactions()).toHaveLength(1);
    });

    it('keeps the OK and NG balances of one item apart', async () => {
      lockBalances(
        { itemId: 'item-1', quantity: 5, qualityStatus: StockQualityStatus.OK },
        { itemId: 'item-1', quantity: 2, qualityStatus: StockQualityStatus.NG },
      );

      await service.postDocument(tx as never, {
        ...context,
        referenceType: InventoryReferenceType.INVENTORY_ISSUE,
        lines: [
          {
            itemId: 'item-1',
            signedQuantity: -2,
            type: InventoryTransactionType.ISSUE,
            qualityStatus: StockQualityStatus.NG,
          },
          {
            itemId: 'item-1',
            signedQuantity: -3,
            type: InventoryTransactionType.ISSUE,
          },
        ],
      });

      expect(decreasedQuantities()).toEqual([-2, -3]);
      expect(insertedTransactions()).toEqual([
        expect.objectContaining({ qualityStatus: StockQualityStatus.NG }),
        expect.objectContaining({ qualityStatus: StockQualityStatus.OK }),
      ]);
    });

    it('issues the whole balance split into decimal lines', async () => {
      lockBalances({ itemId: 'item-1', quantity: 0.3 });

      await service.postDocument(tx as never, {
        ...context,
        lines: [0.1, 0.2].map((quantity) => ({
          itemId: 'item-1',
          signedQuantity: -quantity,
          type: InventoryTransactionType.ISSUE,
        })),
      });

      expect(decreasedQuantities()).toEqual([-0.3]);
    });

    it('rejects an NG issue that the OK balance would cover with 409 E106', async () => {
      lockBalances(
        { itemId: 'item-1', quantity: 9, qualityStatus: StockQualityStatus.OK },
        { itemId: 'item-1', quantity: 1, qualityStatus: StockQualityStatus.NG },
      );

      const failure = await errorOf(
        service.postDocument(tx as never, {
          ...context,
          lines: [
            {
              itemId: 'item-1',
              signedQuantity: -2,
              type: InventoryTransactionType.ISSUE,
              qualityStatus: StockQualityStatus.NG,
            },
          ],
        }),
      );

      expect(failure.errorCode).toBe(ErrorCode.E106);
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('rejects an issue that would make the balance negative with 409 E106 and writes nothing for it', async () => {
      lockBalances({ itemId: 'item-1', quantity: 5 });

      const failure = await errorOf(
        service.postDocument(tx as never, {
          ...context,
          lines: [
            {
              itemId: 'item-1',
              signedQuantity: -5.001,
              type: InventoryTransactionType.ISSUE,
            },
          ],
        }),
      );

      expect(failure).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E106,
      });
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('rejects an issue of an item with no balance row with 409 E106', async () => {
      lockBalances();

      const failure = await errorOf(
        service.postDocument(tx as never, {
          ...context,
          lines: [
            {
              itemId: 'item-new',
              signedQuantity: -1,
              type: InventoryTransactionType.ISSUE,
            },
          ],
        }),
      );

      expect(failure.errorCode).toBe(ErrorCode.E106);
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('stops at the first short line and writes nothing for the document', async () => {
      lockBalances(
        { itemId: 'item-1', quantity: 10 },
        { itemId: 'item-2', quantity: 1 },
        { itemId: 'item-3', quantity: 10 },
      );

      const failure = await errorOf(
        service.postDocument(tx as never, {
          ...context,
          lines: [
            {
              itemId: 'item-1',
              signedQuantity: -2,
              type: InventoryTransactionType.ISSUE,
            },
            {
              itemId: 'item-2',
              signedQuantity: -2,
              type: InventoryTransactionType.ISSUE,
            },
            {
              itemId: 'item-3',
              signedQuantity: -2,
              type: InventoryTransactionType.ISSUE,
            },
          ],
        }),
      );

      expect(failure.errorCode).toBe(ErrorCode.E106);
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('locks every balance once and checks the running balance line by line', async () => {
      lockBalances({ itemId: 'item-1', quantity: 10 });

      await service.postDocument(tx as never, {
        ...context,
        lines: [
          {
            itemId: 'item-1',
            signedQuantity: 2,
            type: InventoryTransactionType.RECEIPT,
          },
          {
            itemId: 'item-1',
            signedQuantity: 1,
            type: InventoryTransactionType.RECEIPT,
          },
        ],
      });

      expect(tx.select).toHaveBeenCalledTimes(1);
      expect(upsertedBalances()).toEqual([
        expect.objectContaining({ itemId: 'item-1', quantity: 3 }),
      ]);
      expect(insertedTransactions()).toHaveLength(2);
    });

    it('does nothing for a document without lines', async () => {
      await service.postDocument(tx as never, { ...context, lines: [] });

      expect(tx.select).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });
  });

  describe('reverseDocument', () => {
    const reverseContext = {
      ...context,
      referenceType: InventoryReferenceType.INVENTORY_ADJUSTMENT,
      referenceId: 'adjustment-id',
    };

    it('writes the opposite sign for each original entry as ADJUSTMENT_IN/ADJUSTMENT_OUT whatever the original type', async () => {
      tx.query.inventoryTransactions.findMany.mockResolvedValue([
        {
          itemId: 'item-1',
          type: InventoryTransactionType.RECEIPT,
          quantity: 5,
          orderItemId: null,
          qualityStatus: StockQualityStatus.OK,
        },
        {
          itemId: 'item-2',
          type: InventoryTransactionType.ISSUE,
          quantity: -3,
          orderItemId: 'order-item-1',
          qualityStatus: StockQualityStatus.NG,
        },
      ]);
      lockBalances({ itemId: 'item-1', quantity: 5 });

      await service.reverseDocument(tx as never, reverseContext);

      expect(upsertedBalances()).toEqual([
        {
          itemId: 'item-2',
          qualityStatus: StockQualityStatus.NG,
          quantity: 3,
        },
      ]);
      expect(decreasedQuantities()).toEqual([-5]);
      expect(insertedTransactions()).toEqual([
        expect.objectContaining({
          itemId: 'item-1',
          qualityStatus: StockQualityStatus.OK,
          type: InventoryTransactionType.ADJUSTMENT_OUT,
          quantity: -5,
          referenceType: InventoryReferenceType.INVENTORY_ADJUSTMENT,
          referenceId: 'adjustment-id',
          orderItemId: null,
        }),
        expect.objectContaining({
          itemId: 'item-2',
          qualityStatus: StockQualityStatus.NG,
          type: InventoryTransactionType.ADJUSTMENT_IN,
          quantity: 3,
          orderItemId: 'order-item-1',
        }),
      ]);
    });

    it('rejects a reversal that would make the balance negative with 409 E106', async () => {
      tx.query.inventoryTransactions.findMany.mockResolvedValue([
        {
          itemId: 'item-1',
          type: InventoryTransactionType.RECEIPT,
          quantity: 5,
          orderItemId: null,
          qualityStatus: StockQualityStatus.OK,
        },
      ]);
      lockBalances({ itemId: 'item-1', quantity: 2 });

      const failure = await errorOf(
        service.reverseDocument(tx as never, reverseContext),
      );

      expect(failure).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E106,
      });
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('writes nothing for a document that has no ledger entries', async () => {
      tx.query.inventoryTransactions.findMany.mockResolvedValue([]);

      await service.reverseDocument(tx as never, reverseContext);

      expect(tx.select).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });
  });
});
