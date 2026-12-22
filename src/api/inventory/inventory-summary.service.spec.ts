import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { vi, type Mock } from 'vitest';

import { StockRankingOrder } from './schemas/get-stock-ranking.req.schema.js';
import { InventorySummaryService } from './inventory-summary.service.js';

// Truy vấn con tồn dùng chung `db.select` với truy vấn xếp hạng; thay bằng cột của bảng tồn để
// các câu SQL kiểm tra vẫn đọc `inventory_balances.quantity`.
vi.mock('./inventory.query.js', async () => {
  const { inventoryBalances: balances } =
    await import('../../database/schemas/index.js');
  return {
    balanceByItemSubquery: vi.fn(() => ({
      itemId: balances.itemId,
      onHand: balances.quantity,
    })),
  };
});

describe('InventorySummaryService', () => {
  let service: InventorySummaryService;
  let where: Mock;
  let orderBy: Mock;
  let limit: Mock;
  let rankedRows: Record<string, unknown>[];

  const renderedWhere = () => {
    const [condition] = where.mock.calls[0] as unknown[];
    return new PgDialect().sqlToQuery(condition as SQL);
  };
  const renderedOrderBy = () =>
    (orderBy.mock.calls[0] as unknown[]).map(
      (term) => new PgDialect().sqlToQuery(term as SQL).sql,
    );

  beforeEach(async () => {
    rankedRows = [];
    limit = vi.fn(() => Promise.resolve(rankedRows));
    orderBy = vi.fn(() => ({ limit }));
    where = vi.fn(() => ({ orderBy }));
    const innerJoin = vi.fn(() => ({ where }));
    const from = vi.fn(() => ({ innerJoin }));
    const mockDb = { select: vi.fn(() => ({ from })) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventorySummaryService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(InventorySummaryService);
  });

  it('ranks the highest stock first by default and only excludes deleted items', async () => {
    await service.getStockRanking({});

    const { sql, params } = renderedWhere();
    expect(sql).toContain('"items"."deleted_at" is null');
    expect(sql).not.toContain('"inventory_balances"."quantity" >');
    expect(params).toEqual([]);
    expect(renderedOrderBy()[0]).toContain('desc');
    expect(renderedOrderBy()[1]).toContain('"items"."code"');
  });

  it('limits to 20 items by default and to the requested limit otherwise', async () => {
    await service.getStockRanking({});
    await service.getStockRanking({ limit: 5 });

    expect(limit).toHaveBeenNthCalledWith(1, 20);
    expect(limit).toHaveBeenNthCalledWith(2, 5);
  });

  it('drops out-of-stock items when asked for in-stock only', async () => {
    await service.getStockRanking({ inStockOnly: true });

    const { sql, params } = renderedWhere();
    expect(sql).toContain('"inventory_balances"."quantity" > $1');
    expect(params).toEqual(['0']);
    expect(renderedOrderBy()[0]).toContain('desc');
  });

  it('ranks the lowest stock first and always drops out-of-stock items', async () => {
    await service.getStockRanking({ order: StockRankingOrder.LOWEST });

    const { sql, params } = renderedWhere();
    expect(sql).toContain('"inventory_balances"."quantity" > $1');
    expect(params).toEqual(['0']);
    expect(renderedOrderBy()[0]).toContain('asc');
  });

  it('keeps out-of-stock items for below minimum stock, only for items that have a minimum', async () => {
    await service.getStockRanking({ belowMinStock: true });

    const { sql, params } = renderedWhere();
    expect(sql).toContain('"items"."min_stock" > $1');
    expect(sql).toContain(
      '"inventory_balances"."quantity" < "items"."min_stock"',
    );
    expect(sql).not.toContain('"inventory_balances"."quantity" > ');
    expect(params).toEqual(['0']);
  });

  it('lets below minimum stock win over in-stock only and lowest order', async () => {
    await service.getStockRanking({
      belowMinStock: true,
      inStockOnly: true,
      order: StockRankingOrder.LOWEST,
    });

    const { sql } = renderedWhere();
    expect(sql).not.toContain('"inventory_balances"."quantity" > ');
    expect(renderedOrderBy()[0]).toContain('asc');
  });

  it('returns only the exposed fields of each ranked item', async () => {
    rankedRows = [
      {
        id: 'item-1',
        code: 'VT-1',
        name: 'Vật tư 1',
        quantity: 3,
        minStock: 10,
        secret: 'x',
      },
    ];

    const ranking = await service.getStockRanking({});

    expect(ranking).toHaveLength(1);
    expect(ranking[0]).toMatchObject({
      id: 'item-1',
      code: 'VT-1',
      quantity: 3,
      minStock: 10,
    });
    expect(ranking[0]).not.toHaveProperty('secret');
  });
});
