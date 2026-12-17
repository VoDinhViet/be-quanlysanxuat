import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';
import { vi, type Mock } from 'vitest';

import { OrderBy } from '../../constants/app.constant.js';
import {
  InventoryReferenceType,
  InventoryTransactionType,
  inventoryTransactions,
  ItemType,
} from '../../database/schemas/index.js';
import { chainableMock } from '../../test-utils/chainable-mock.js';
import type { QueryMockArgs } from '../../test-utils/chainable-mock.js';
import { InventoryService } from './inventory.service.js';
import {
  balanceByItemSubquery,
  openOrderDemandByItemSubquery,
} from './inventory.query.js';

// Các truy vấn con đọc tồn dùng chung `db.select` với truy vấn chính, thay bằng bảng giả để thứ tự
// `select` chỉ còn truy vấn chính rồi đến truy vấn đếm.
vi.mock('./inventory.query.js', () => ({
  balanceByItemSubquery: vi.fn(() => ({
    itemId: 'item_id',
    onHand: 'on_hand',
  })),
  openOrderDemandByItemSubquery: vi.fn(() => ({
    itemId: 'item_id',
    demand: 'demand',
  })),
}));
vi.mock('../inventory-requisitions/inventory-requisitions.query.js', () => ({
  reservedQuantitySubquery: vi.fn(() => ({
    itemId: 'item_id',
    reservedQuantity: 'reserved_quantity',
  })),
}));
vi.mock('../outbound-orders/outbound-orders.query.js', () => ({
  outboundHeldQuantityByItemSubquery: vi.fn(() => ({
    itemId: 'item_id',
    heldQuantity: 'held_quantity',
  })),
}));

// Bộ lọc của truy vấn quan hệ nằm trong `where.RAW`, gọi với bảng thật để lấy SQL.
const rawWhere = (where: unknown) =>
  (
    where as {
      RAW: (table: typeof inventoryTransactions) => SQL | typeof EmptyFilter;
    }
  ).RAW(inventoryTransactions);

const renderWhere = (where: unknown) =>
  new PgDialect().sqlToQuery(rawWhere(where) as SQL);

describe('InventoryService', () => {
  let service: InventoryService;
  let mockDb: {
    select: Mock;
    query: { inventoryTransactions: { findMany: Mock } };
  };

  const pageOf = (overrides: Record<string, unknown> = {}) => ({
    limit: 10,
    page: 2,
    order: OrderBy.ASC,
    ...overrides,
  });

  beforeEach(async () => {
    mockDb = {
      select: chainableMock([]),
      query: { inventoryTransactions: { findMany: vi.fn() } },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(InventoryService);
  });

  describe('getInventoryBalances', () => {
    it('returns the balances with their reserved quantity and the pagination of the total', async () => {
      mockDb.select
        .mockReturnValueOnce(
          chainableMock([
            {
              id: 'balance-1',
              itemId: 'item-1',
              quantity: 12,
              reservedQuantity: 5,
              updatedAt: new Date('2026-11-30T00:00:00.000Z'),
              item: {
                id: 'item-1',
                code: 'VT-1',
                revision: 'R01',
                name: 'Vật tư 1',
              },
            },
          ])(),
        )
        .mockReturnValueOnce(chainableMock([{ total: 23 }])());

      const page = await service.getInventoryBalances(pageOf());

      expect(page.data).toEqual([
        expect.objectContaining({
          id: 'balance-1',
          quantity: 12,
          reservedQuantity: 5,
        }),
      ]);
      expect(page.pagination).toMatchObject({
        totalRecords: 23,
        totalPages: 3,
        currentPage: 2,
        previousPage: 1,
        nextPage: 3,
      });
    });

    it('returns an empty page when there is no balance', async () => {
      mockDb.select
        .mockReturnValueOnce(chainableMock([])())
        .mockReturnValueOnce(chainableMock([{ total: 0 }])());

      const page = await service.getInventoryBalances(pageOf({ page: 1 }));

      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBe(0);
    });
  });

  describe('getInventoryTransactions', () => {
    const findOptions = () =>
      (
        mockDb.query.inventoryTransactions.findMany.mock.calls[0] as unknown[]
      )[0] as QueryMockArgs;

    beforeEach(() => {
      mockDb.query.inventoryTransactions.findMany.mockResolvedValue([]);
      mockDb.select.mockReturnValue(chainableMock([{ total: 0 }])());
    });

    it('pages the ledger newest first with the item and the creator', async () => {
      await service.getInventoryTransactions(pageOf());

      expect(findOptions()).toMatchObject({
        limit: 10,
        offset: 10,
        with: { item: true, creatorBy: true },
      });
      expect(findOptions().orderBy).toEqual({
        transactionDate: 'desc',
        createdAt: 'desc',
      });
    });

    it('returns the entries with the pagination of the total', async () => {
      mockDb.query.inventoryTransactions.findMany.mockResolvedValue([
        {
          id: 'transaction-1',
          itemId: 'item-1',
          type: InventoryTransactionType.RECEIPT,
          quantity: 4,
          referenceType: InventoryReferenceType.INVENTORY_RECEIPT,
          referenceId: 'receipt-1',
          transactionDate: new Date('2026-11-30T00:00:00.000Z'),
          creatorBy: null,
          createdAt: new Date('2026-11-30T00:00:00.000Z'),
          item: {
            id: 'item-1',
            code: 'VT-1',
            revision: 'R01',
            name: 'Vật tư 1',
          },
        },
      ]);
      mockDb.select.mockReturnValue(chainableMock([{ total: 11 }])());

      const page = await service.getInventoryTransactions(pageOf());

      expect(page.data).toEqual([
        expect.objectContaining({
          id: 'transaction-1',
          type: InventoryTransactionType.RECEIPT,
          quantity: 4,
        }),
      ]);
      expect(page.pagination).toMatchObject({
        totalRecords: 11,
        totalPages: 2,
      });
    });

    it('applies no filter when the query has none', async () => {
      await service.getInventoryTransactions(pageOf());

      expect(rawWhere(findOptions().where)).toBe(EmptyFilter);
    });

    it('filters by item, type and reference type', async () => {
      await service.getInventoryTransactions(
        pageOf({
          itemId: 'item-1',
          type: InventoryTransactionType.ISSUE,
          referenceType: InventoryReferenceType.INVENTORY_ISSUE,
        }),
      );

      const { params } = renderWhere(findOptions().where);
      expect(params).toEqual([
        'item-1',
        InventoryTransactionType.ISSUE,
        InventoryReferenceType.INVENTORY_ISSUE,
      ]);
    });

    it('filters by the type of the item through a subquery on items', async () => {
      await service.getInventoryTransactions(pageOf({ itemType: ItemType.FG }));

      // Truy vấn con là chuỗi giả của `select` nên chỉ kiểm có điều kiện và truy vấn con được dựng.
      expect(findOptions().where).toBeDefined();
      expect(mockDb.select).toHaveBeenCalledTimes(2);
    });

    it('keeps the whole end day by using the start of the next day as an exclusive bound', async () => {
      await service.getInventoryTransactions(
        pageOf({
          startDate: new Date('2026-11-01T00:00:00.000Z'),
          endDate: new Date('2026-11-30T00:00:00.000Z'),
        }),
      );

      const { sql, params } = renderWhere(findOptions().where);
      expect(params).toEqual([
        new Date('2026-11-01T00:00:00.000Z').toISOString(),
        new Date('2026-12-01T00:00:00.000Z').toISOString(),
      ]);
      expect(sql).toContain('>=');
      expect(sql).toContain('<');
      expect(sql).not.toContain('<=');
    });
  });

  describe('getStockLevels', () => {
    it('returns an empty map without querying when there is no item', async () => {
      const stockLevels = await service.getStockLevels([]);

      expect(stockLevels.size).toBe(0);
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('maps the on-hand and open order demand of each item by item id', async () => {
      mockDb.select.mockReturnValue(
        chainableMock([
          { itemId: 'item-1', onHand: 10, reserved: 4 },
          { itemId: 'item-2', onHand: 0, reserved: 0 },
        ])(),
      );

      const stockLevels = await service.getStockLevels(['item-1', 'item-2']);

      expect(stockLevels).toEqual(
        new Map([
          ['item-1', { onHand: 10, reserved: 4 }],
          ['item-2', { onHand: 0, reserved: 0 }],
        ]),
      );
    });

    it('leaves an unknown item out of the map', async () => {
      mockDb.select.mockReturnValue(chainableMock([])());

      const stockLevels = await service.getStockLevels(['item-unknown']);

      expect(stockLevels.has('item-unknown')).toBe(false);
    });

    it('passes the order to exclude to the open order demand and reads the current balance', async () => {
      mockDb.select.mockReturnValue(chainableMock([])());

      await service.getStockLevels(['item-1'], 'order-1');

      expect(openOrderDemandByItemSubquery).toHaveBeenCalledWith(
        mockDb,
        'order-1',
      );
      expect(balanceByItemSubquery).toHaveBeenCalledWith(mockDb);
    });
  });
});
