import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { getTableColumns, sql } from 'drizzle-orm';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  inventoryTransactions,
  StockQualityStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { StockStatus } from '../inventory/inventory.constant.js';
import {
  balanceByItemSubquery,
  stockStatusCondition,
} from '../inventory/inventory.query.js';
import { OrderBy } from '../../constants/app.constant.js';
import { InventoryProductsService } from './inventory-products.service.js';
import { productLedgerSubquery } from './product-ledger.query.js';

// Các truy vấn con tồn dùng chung `db.select` với truy vấn chính, thay bằng bảng giả để thứ tự
// `select` chỉ còn các truy vấn của chính service.
vi.mock('../inventory/inventory.query.js', () => ({
  balanceByItemSubquery: vi.fn(() => ({
    itemId: 'item_id',
    onHand: 'on_hand',
    okOnHand: 'ok_on_hand',
    ngOnHand: 'ng_on_hand',
  })),
  openOrderDemandByItemSubquery: vi.fn(() => ({
    itemId: 'item_id',
    demand: 'demand',
  })),
  stockStatusCondition: vi.fn(
    async () =>
      (await vi.importActual<{ sql: typeof sql }>('drizzle-orm')).sql`true`,
  ),
}));
vi.mock('../outbound-orders/outbound-orders.query.js', () => ({
  outboundHeldQuantityByItemSubquery: vi.fn(() => ({
    itemId: 'item_id',
    heldQuantity: 'held_quantity',
  })),
}));
vi.mock('./product-ledger.query.js', async () => ({
  ...(await vi.importActual<object>('./product-ledger.query.js')),
  productLedgerSubquery: vi.fn(),
}));

// Dòng sổ kho đủ field: schema response bắt buộc đủ, thiếu field là lỗi 500.
const ledgerRow = (overrides: Record<string, unknown>) => ({
  id: 'transaction-id',
  transactionDate: new Date('2026-11-20T00:00:00.000Z'),
  createdAt: new Date('2026-11-20T01:00:00.000Z'),
  quantity: 1,
  qualityStatus: StockQualityStatus.OK,
  balanceAfter: 1,
  inventoryReceipt: null,
  inventoryIssue: null,
  productionJob: null,
  order: null,
  outboundOrder: null,
  note: null,
  creatorBy: null,
  ...overrides,
});

const page = (overrides: Record<string, unknown> = {}) => ({
  limit: 10,
  page: 1,
  order: OrderBy.ASC,
  ...overrides,
});

describe('InventoryProductsService', () => {
  let service: InventoryProductsService;
  let mockDb: { select: Mock };

  // `select` theo thứ tự service gọi, mỗi lượt là một kết quả đã chọn trước.
  const queueSelects = (...selectResults: unknown[]) => {
    for (const selectResult of selectResults) {
      mockDb.select.mockReturnValueOnce(chainable(selectResult));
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

  beforeEach(async () => {
    vi.clearAllMocks();
    mockDb = { select: vi.fn() };
    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryProductsService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(InventoryProductsService);
  });

  describe('getInventoryProducts', () => {
    it('returns the finished goods with their stock figures and the pagination of the total', async () => {
      queueSelects(
        [
          {
            id: 'item-1',
            code: 'TP-1',
            revision: 'A',
            name: 'Thành phẩm 1',
            unit: { id: 'unit-1', code: 'CAI', name: 'Cái' },
            image: null,
            onHand: 10,
            okOnHand: 8,
            ngOnHand: 2,
            reserved: 3,
            bomDemand: 2,
            available: 5,
            minStock: 99,
          },
        ],
        [{ total: 25 }],
      );

      const products = await service.getInventoryProducts(page({ page: 2 }));

      expect(products.data).toEqual([
        expect.objectContaining({
          id: 'item-1',
          onHand: 10,
          okOnHand: 8,
          ngOnHand: 2,
          reserved: 3,
          bomDemand: 2,
          available: 5,
        }),
      ]);
      expect(products.data[0]).not.toHaveProperty('minStock');
      expect(products.pagination).toMatchObject({
        totalRecords: 25,
        totalPages: 3,
        currentPage: 2,
      });
    });

    it('returns an empty page when there is no finished good', async () => {
      queueSelects([], [{ total: 0 }]);

      const products = await service.getInventoryProducts(page());

      expect(products.data).toEqual([]);
      expect(products.pagination.totalRecords).toBe(0);
    });

    it('reads the current balance without a date and does not filter by status', async () => {
      queueSelects([], [{ total: 0 }]);

      await service.getInventoryProducts(page());

      expect(balanceByItemSubquery).toHaveBeenCalledWith(mockDb, undefined);
      expect(stockStatusCondition).not.toHaveBeenCalled();
    });

    it('reads the balance as of the given date', async () => {
      queueSelects([], [{ total: 0 }]);
      const asOfDate = new Date('2026-11-15T00:00:00.000Z');

      await service.getInventoryProducts(page({ asOfDate }));

      expect(balanceByItemSubquery).toHaveBeenCalledWith(mockDb, asOfDate);
    });

    it('filters by stock status when one is given', async () => {
      queueSelects([], [{ total: 0 }]);

      await service.getInventoryProducts(
        page({ status: StockStatus.SHORTAGE }),
      );

      expect(stockStatusCondition).toHaveBeenCalledWith(
        expect.any(Function),
        StockStatus.SHORTAGE,
      );
    });
  });

  describe('getProductLedger', () => {
    beforeEach(() => {
      (productLedgerSubquery as Mock).mockReturnValue({
        ...getTableColumns(inventoryTransactions),
        balanceAfter: sql`balance_after`,
      });
    });

    it('rejects an item that is not an existing finished good with 404 E007 before reading the ledger', async () => {
      queueSelects([]);

      const failure = await errorOf(
        service.getProductLedger('item-unknown', page()),
      );

      expect(failure).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E007,
      });
      expect(productLedgerSubquery).not.toHaveBeenCalled();
      expect(mockDb.select).toHaveBeenCalledTimes(1);
    });

    it('builds the ledger of the requested item and returns its entries with the running balance', async () => {
      queueSelects(
        [{ id: 'item-1' }],
        [
          ledgerRow({
            id: 'transaction-2',
            transactionDate: new Date('2026-11-20T00:00:00.000Z'),
            createdAt: new Date('2026-11-20T01:00:00.000Z'),
            quantity: -3,
            balanceAfter: 7,
            note: 'Xuất bán',
          }),
          ledgerRow({
            id: 'transaction-1',
            transactionDate: new Date('2026-11-10T00:00:00.000Z'),
            createdAt: new Date('2026-11-10T01:00:00.000Z'),
            quantity: 10,
            balanceAfter: 10,
            note: null,
          }),
        ],
        [{ total: 2 }],
      );

      const ledger = await service.getProductLedger('item-1', page());

      expect(productLedgerSubquery).toHaveBeenCalledWith(mockDb, 'item-1');
      expect(ledger.data).toEqual([
        expect.objectContaining({
          id: 'transaction-2',
          quantity: -3,
          balanceAfter: 7,
        }),
        expect.objectContaining({
          id: 'transaction-1',
          quantity: 10,
          balanceAfter: 10,
        }),
      ]);
      expect(ledger.pagination.totalRecords).toBe(2);
    });

    it('returns an empty page for a finished good without any transaction', async () => {
      queueSelects([{ id: 'item-1' }], [], [{ total: 0 }]);

      const ledger = await service.getProductLedger('item-1', page());

      expect(ledger.data).toEqual([]);
      expect(ledger.pagination.totalRecords).toBe(0);
    });
  });
});
