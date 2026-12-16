import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  inventoryBalances,
  InventoryReferenceType,
  inventoryTransactions,
  InventoryTransactionType,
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
  let setValues: Mock;
  let updateWhere: Mock;

  // `tx.select` theo thứ tự service gọi: một lượt khoá cả phiếu, rồi mỗi dòng đọc lại tồn của mình.
  const queueSelects = (
    lockedBalances: unknown[],
    ...lineBalances: unknown[]
  ) => {
    tx.select.mockReturnValueOnce(chainable(lockedBalances));
    for (const lineBalance of lineBalances) {
      tx.select.mockReturnValueOnce(
        chainable(lineBalance ? [lineBalance] : []),
      );
    }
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
      .map((call) => call[0]);
  const insertedBalances = () =>
    (insertValues.mock.calls as unknown[][])
      .filter((_call, position) => {
        const [table] = tx.insert.mock.calls[position] as unknown[];
        return table === inventoryBalances;
      })
      .map((call) => call[0]);
  const updatedQuantities = () =>
    (setValues.mock.calls as unknown[][]).map(
      (call) => (call[0] as { quantity: number }).quantity,
    );

  beforeEach(async () => {
    insertValues = vi.fn().mockResolvedValue(undefined);
    updateWhere = vi.fn().mockResolvedValue(undefined);
    setValues = vi.fn(() => ({ where: updateWhere }));
    tx = {
      select: vi.fn(),
      insert: vi.fn(() => ({ values: insertValues })),
      update: vi.fn(() => ({ set: setValues })),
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
      queueSelects([], { id: 'balance-1', itemId: 'item-1', quantity: 10 });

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

      expect(updatedQuantities()).toEqual([14]);
      expect(insertedBalances()).toEqual([]);
      expect(insertedTransactions()).toEqual([
        {
          itemId: 'item-1',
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
      queueSelects([], { id: 'balance-1', itemId: 'item-1', quantity: 10 });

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

      expect(updatedQuantities()).toEqual([4]);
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
      queueSelects([], { id: 'balance-1', itemId: 'item-1', quantity: 6 });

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

      expect(updatedQuantities()).toEqual([0]);
    });

    it('creates the balance row when an item has never had stock', async () => {
      queueSelects([], undefined);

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

      expect(insertedBalances()).toEqual([{ itemId: 'item-new', quantity: 3 }]);
      expect(tx.update).not.toHaveBeenCalled();
      expect(insertedTransactions()).toHaveLength(1);
    });

    it('rejects an issue that would make the balance negative with 409 E106 and writes nothing for it', async () => {
      queueSelects([], { id: 'balance-1', itemId: 'item-1', quantity: 5 });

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
      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('rejects an issue of an item with no balance row with 409 E106', async () => {
      queueSelects([], undefined);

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

    it('stops at the first short line and does not apply the lines after it', async () => {
      queueSelects(
        [],
        { id: 'balance-1', itemId: 'item-1', quantity: 10 },
        { id: 'balance-2', itemId: 'item-2', quantity: 1 },
        { id: 'balance-3', itemId: 'item-3', quantity: 10 },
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
      // Dòng đầu đã ghi; việc huỷ nó là của transaction của nơi gọi, nên dòng sau dòng lỗi không được chạm tới.
      expect(updatedQuantities()).toEqual([8]);
      expect(tx.select).toHaveBeenCalledTimes(3);
    });

    it('locks the balances of the distinct items once before applying the first line', async () => {
      queueSelects(
        [],
        { id: 'balance-1', itemId: 'item-1', quantity: 10 },
        { id: 'balance-1', itemId: 'item-1', quantity: 12 },
      );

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

      // 1 lượt khoá cả phiếu + 2 lượt đọc tồn của hai dòng; khoá xong mới có lệnh ghi đầu tiên.
      expect(tx.select).toHaveBeenCalledTimes(3);
      expect(tx.select.mock.invocationCallOrder[0]).toBeLessThan(
        tx.update.mock.invocationCallOrder[0],
      );
      expect(updatedQuantities()).toEqual([12, 13]);
    });

    it('does nothing for a document without lines', async () => {
      await service.postDocument(tx as never, { ...context, lines: [] });

      expect(tx.select).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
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
        },
        {
          itemId: 'item-2',
          type: InventoryTransactionType.ISSUE,
          quantity: -3,
          orderItemId: 'order-item-1',
        },
      ]);
      queueSelects(
        [],
        { id: 'balance-1', itemId: 'item-1', quantity: 5 },
        { id: 'balance-2', itemId: 'item-2', quantity: 0 },
      );

      await service.reverseDocument(tx as never, reverseContext);

      expect(updatedQuantities()).toEqual([0, 3]);
      expect(insertedTransactions()).toEqual([
        expect.objectContaining({
          itemId: 'item-1',
          type: InventoryTransactionType.ADJUSTMENT_OUT,
          quantity: -5,
          referenceType: InventoryReferenceType.INVENTORY_ADJUSTMENT,
          referenceId: 'adjustment-id',
          orderItemId: null,
        }),
        expect.objectContaining({
          itemId: 'item-2',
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
        },
      ]);
      // Hàng nhập đã bị lấy đi một phần nên không còn đủ để đảo bút toán.
      queueSelects([], { id: 'balance-1', itemId: 'item-1', quantity: 2 });

      const failure = await errorOf(
        service.reverseDocument(tx as never, reverseContext),
      );

      expect(failure).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E106,
      });
      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('writes nothing for a document that has no ledger entries', async () => {
      tx.query.inventoryTransactions.findMany.mockResolvedValue([]);

      await service.reverseDocument(tx as never, reverseContext);

      expect(tx.select).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });
  });
});
