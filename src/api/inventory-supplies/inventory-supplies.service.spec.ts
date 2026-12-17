import { HttpStatus, StreamableFile } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import ExcelJS from 'exceljs';
import { sql } from 'drizzle-orm';
import { vi, type Mock } from 'vitest';

import { EXPORT_ROW_LIMIT, XLSX_MIME } from '../../common/utils/excel.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { InventoryRequisitionType } from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import {
  balanceByItemSubquery,
  stockStatusCondition,
} from '../inventory/inventory.query.js';
import { heldRequisitionLinesSubquery } from '../inventory-requisitions/inventory-requisitions.query.js';
import { StockStatus } from '../inventory/inventory.constant.js';
import { InventorySuppliesService } from './inventory-supplies.service.js';
import { OrderBy } from '../../constants/app.constant.js';

// Các truy vấn con tồn dùng chung `db.select` với truy vấn chính, thay bằng bảng giả để thứ tự
// `select` chỉ còn các truy vấn của chính service.
vi.mock('../inventory/inventory.query.js', () => ({
  balanceByItemSubquery: vi.fn(() => ({
    itemId: 'item_id',
    onHand: 'on_hand',
  })),
  stockStatusCondition: vi.fn(
    async () =>
      (await vi.importActual<{ sql: typeof sql }>('drizzle-orm')).sql`true`,
  ),
}));
vi.mock('../inventory/available-quantity.query.js', async () => {
  const { sql: sqlTag } = await vi.importActual<{ sql: typeof sql }>(
    'drizzle-orm',
  );
  return {
    stockSqlFragments: vi.fn(() => ({
      onHandSql: () => sqlTag`on_hand`,
      reservedSql: () => sqlTag`reserved`,
      bomDemandSql: () => sqlTag`bom_demand`,
      availableSql: () => sqlTag`available`,
    })),
  };
});
vi.mock(
  '../inventory-requisitions/inventory-requisitions.query.js',
  async () => {
    const { sql: sqlTag } = await vi.importActual<{ sql: typeof sql }>(
      'drizzle-orm',
    );
    return {
      requisitionHeldQuantityByItemSubquery: vi.fn(() => ({
        itemId: 'item_id',
      })),
      remainingBomDemandByItemSubquery: vi.fn(() => ({ itemId: 'item_id' })),
      heldRequisitionLinesSubquery: vi.fn(() => ({
        approvedAt: sqlTag`approved_at`,
        code: sqlTag`code`,
        quantity: sqlTag`quantity`,
      })),
    };
  },
);

const page = (overrides: Record<string, unknown> = {}) => ({
  limit: 10,
  page: 1,
  order: OrderBy.ASC,
  ...overrides,
});

describe('InventorySuppliesService', () => {
  let service: InventorySuppliesService;
  let mockDb: { select: Mock };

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
  const worksheetOf = async (file: StreamableFile) => {
    const chunks: Buffer[] = [];
    for await (const chunk of file.getStream()) {
      chunks.push(chunk as Buffer);
    }
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.concat(chunks) as unknown as ArrayBuffer);
    return workbook.worksheets[0];
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    mockDb = { select: vi.fn() };
    const moduleRef = await Test.createTestingModule({
      providers: [
        InventorySuppliesService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(InventorySuppliesService);
  });

  describe('getInventorySupplies', () => {
    it('returns the materials with their stock figures and the pagination of the total', async () => {
      queueSelects(
        [
          {
            id: 'item-1',
            code: 'VT-1',
            name: 'Vật tư 1',
            unit: { id: 'unit-1', code: 'CAI', name: 'Cái' },
            itemCategory: null,
            supplier: null,
            image: null,
            minStock: 10,
            onHand: 20,
            reserved: 5,
            bomDemand: 3,
            available: 12,
          },
        ],
        [{ total: 41 }],
      );

      const supplies = await service.getInventorySupplies(page({ page: 3 }));

      expect(supplies.data).toEqual([
        expect.objectContaining({
          id: 'item-1',
          onHand: 20,
          reserved: 5,
          bomDemand: 3,
          available: 12,
          minStock: 10,
        }),
      ]);
      expect(supplies.pagination).toMatchObject({
        totalRecords: 41,
        totalPages: 5,
        currentPage: 3,
      });
    });

    it('reads the current balance without a date and does not filter by status', async () => {
      queueSelects([], [{ total: 0 }]);

      await service.getInventorySupplies(page());

      expect(balanceByItemSubquery).toHaveBeenCalledWith(mockDb, undefined);
      expect(stockStatusCondition).not.toHaveBeenCalled();
    });

    it('reads the balance as of the given date and filters by the given status', async () => {
      queueSelects([], [{ total: 0 }]);
      const asOfDate = new Date('2026-11-15T00:00:00.000Z');

      await service.getInventorySupplies(
        page({ asOfDate, status: StockStatus.WARNING }),
      );

      expect(balanceByItemSubquery).toHaveBeenCalledWith(mockDb, asOfDate);
      expect(stockStatusCondition).toHaveBeenCalledWith(
        expect.any(Function),
        StockStatus.WARNING,
      );
    });
  });

  describe('exportInventorySupplies', () => {
    it('writes one sheet row per material with the status label and returns an xlsx attachment', async () => {
      queueSelects([
        {
          code: 'VT-1',
          name: 'Vật tư 1',
          unitName: 'Cái',
          minStock: 10,
          onHand: 20,
          reserved: 5,
          bomDemand: 3,
          available: 12,
        },
        {
          code: 'VT-2',
          name: 'Vật tư 2',
          unitName: 'Kg',
          minStock: 10,
          onHand: 1,
          reserved: 0,
          bomDemand: 4,
          available: -3,
        },
      ]);

      const file = await service.exportInventorySupplies({});

      expect(file.getHeaders()).toMatchObject({ type: XLSX_MIME });
      expect(file.getHeaders().disposition).toMatch(
        /^attachment; filename="inventory-supplies-.+\.xlsx"$/,
      );
      const worksheet = await worksheetOf(file);
      expect(worksheet.rowCount).toBe(3);
      expect(worksheet.getRow(2).values).toEqual([
        undefined,
        'VT-1',
        'Vật tư 1',
        'Cái',
        20,
        15,
        5,
        3,
        12,
        10,
        'Bình thường',
      ]);
      expect(worksheet.getRow(3).getCell(10).value).toBe('Thiếu');
    });

    it('exports a header-only file when nothing matches', async () => {
      queueSelects([]);

      const worksheet = await worksheetOf(
        await service.exportInventorySupplies({}),
      );

      expect(worksheet.rowCount).toBe(1);
    });

    it('allows exactly the row limit', async () => {
      queueSelects(
        Array.from({ length: EXPORT_ROW_LIMIT }, (_unused, position) => ({
          code: `VT-${position}`,
          name: 'Vật tư',
          unitName: 'Cái',
          minStock: 0,
          onHand: 1,
          reserved: 0,
          bomDemand: 0,
          available: 1,
        })),
      );

      const file = await service.exportInventorySupplies({});

      expect(file).toBeInstanceOf(StreamableFile);
    });

    it('rejects an export over the row limit with 422 E336 instead of cutting it', async () => {
      queueSelects(
        Array.from({ length: EXPORT_ROW_LIMIT + 1 }, () => ({
          code: 'VT',
          name: 'Vật tư',
          unitName: 'Cái',
          minStock: 0,
          onHand: 0,
          reserved: 0,
          bomDemand: 0,
          available: 0,
        })),
      );

      const failure = await errorOf(service.exportInventorySupplies({}));

      expect(failure).toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E336,
      });
    });

    it('applies the date and the status of the request like the list does', async () => {
      queueSelects([]);
      const asOfDate = new Date('2026-11-15T00:00:00.000Z');

      await service.exportInventorySupplies({
        asOfDate,
        status: StockStatus.SHORTAGE,
      });

      expect(balanceByItemSubquery).toHaveBeenCalledWith(mockDb, asOfDate);
      expect(stockStatusCondition).toHaveBeenCalledWith(
        expect.any(Function),
        StockStatus.SHORTAGE,
      );
    });
  });

  describe('getHeldRequisitions', () => {
    it('rejects an item that is not an existing material with 404 E007 before building the held lines', async () => {
      queueSelects([]);

      const failure = await errorOf(
        service.getHeldRequisitions('item-unknown', page()),
      );

      expect(failure).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E007,
      });
      expect(heldRequisitionLinesSubquery).not.toHaveBeenCalled();
      expect(mockDb.select).toHaveBeenCalledTimes(1);
    });

    it('passes the item and the filters of the request to the held lines', async () => {
      queueSelects([{ id: 'item-1' }], [], [{ total: 0, totalQuantity: 0 }]);

      await service.getHeldRequisitions(
        'item-1',
        page({
          q: 'PL-1',
          departmentId: 'department-1',
          type: InventoryRequisitionType.PRODUCTION,
        }),
      );

      expect(heldRequisitionLinesSubquery).toHaveBeenCalledWith(mockDb, {
        itemId: 'item-1',
        keyword: '%PL-1%',
        departmentId: 'department-1',
        type: InventoryRequisitionType.PRODUCTION,
      });
    });

    it('searches without a keyword when the request has none', async () => {
      queueSelects([{ id: 'item-1' }], [], [{ total: 0, totalQuantity: 0 }]);

      await service.getHeldRequisitions('item-1', page());

      expect(heldRequisitionLinesSubquery).toHaveBeenCalledWith(
        mockDb,
        expect.objectContaining({ keyword: undefined }),
      );
    });

    it('returns the held lines with the total quantity of all matches, not of the page', async () => {
      queueSelects(
        [{ id: 'item-1' }],
        [
          {
            requisitionId: 'requisition-1',
            code: 'PL-1',
            approvedAt: new Date('2026-11-20T00:00:00.000Z'),
            jobCode: null,
            poOrReason: null,
            departmentName: null,
            creatorName: null,
            quantity: 4,
            note: null,
          },
        ],
        [{ total: 12, totalQuantity: 37.5 }],
      );

      const held = await service.getHeldRequisitions(
        'item-1',
        page({ limit: 1 }),
      );

      expect(held.data).toEqual([
        expect.objectContaining({ code: 'PL-1', quantity: 4 }),
      ]);
      expect(held.totalQuantity).toBe(37.5);
      expect(held.pagination).toMatchObject({
        totalRecords: 12,
        totalPages: 12,
      });
    });
  });
});
