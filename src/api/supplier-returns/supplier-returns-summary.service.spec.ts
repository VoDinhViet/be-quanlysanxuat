import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { PgDialect } from 'drizzle-orm/pg-core';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { InventoryDocumentStatus } from '../../database/schemas/index.js';
import { SupplierReturnSummaryGroupBy } from './supplier-returns.constant.js';
import { SupplierReturnsSummaryService } from './supplier-returns-summary.service.js';

describe('SupplierReturnsSummaryService', () => {
  let service: SupplierReturnsSummaryService;
  let from: Mock;
  let innerJoin: Mock;
  let where: Mock;
  let groupBy: Mock;
  let limit: Mock;
  let summaries: Record<string, unknown>[];

  const paramsOfWhere = () => {
    const [condition] = where.mock.calls[0] as unknown[];
    return new PgDialect().sqlToQuery(condition as never).params;
  };

  beforeEach(async () => {
    summaries = [];
    // Nhóm theo trạng thái dừng ở `orderBy`, nhóm theo NCC còn `limit`: một `orderBy` trả cả hai.
    limit = vi.fn(() => Promise.resolve(summaries));
    const orderBy = vi.fn(() =>
      Object.assign(Promise.resolve(summaries), { limit }),
    );
    groupBy = vi.fn(() => ({ orderBy }));
    where = vi.fn(() => ({ groupBy }));
    innerJoin = vi.fn(() => ({ where }));
    from = vi.fn(() => ({ where, innerJoin }));
    const mockDb = { select: vi.fn(() => ({ from })) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        SupplierReturnsSummaryService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(SupplierReturnsSummaryService);
  });

  describe('grouped by status', () => {
    it('is the default grouping and does not join suppliers or limit', async () => {
      await service.getSummary({});

      expect(innerJoin).not.toHaveBeenCalled();
      expect(limit).not.toHaveBeenCalled();
      // Không có bộ lọc thì `and()` rỗng, không còn điều kiện nào để gắn vào `where`.
      expect(where.mock.calls[0]).toEqual([undefined]);
    });

    it('groups by status when asked explicitly and ignores the limit', async () => {
      await service.getSummary({
        groupBy: SupplierReturnSummaryGroupBy.STATUS,
        limit: 3,
      });

      expect(limit).not.toHaveBeenCalled();
    });

    it('filters one status and the return date range, both ends included', async () => {
      await service.getSummary({
        status: InventoryDocumentStatus.POSTED,
        startDate: '2026-11-01',
        endDate: '2026-11-30',
      });

      expect(paramsOfWhere()).toEqual([
        '2026-11-01',
        '2026-11-30',
        InventoryDocumentStatus.POSTED,
      ]);
    });

    it('returns the summaries the query produced', async () => {
      summaries = [
        { status: 'POSTED', returnCount: 2, totalQuantity: 14 },
        { status: 'DRAFT', returnCount: 1, totalQuantity: 3 },
      ];

      expect(await service.getSummary({})).toEqual(summaries);
    });
  });

  describe('grouped by supplier', () => {
    it('joins suppliers and limits to 20 by default', async () => {
      await service.getSummary({
        groupBy: SupplierReturnSummaryGroupBy.SUPPLIER,
      });

      expect(innerJoin).toHaveBeenCalledTimes(1);
      expect(limit).toHaveBeenCalledWith(20);
    });

    it('limits to the requested number of suppliers', async () => {
      await service.getSummary({
        groupBy: SupplierReturnSummaryGroupBy.SUPPLIER,
        limit: 5,
      });

      expect(limit).toHaveBeenCalledWith(5);
    });

    it('applies the same status and date filters as the status grouping', async () => {
      await service.getSummary({
        groupBy: SupplierReturnSummaryGroupBy.SUPPLIER,
        status: InventoryDocumentStatus.DRAFT,
        startDate: '2026-11-01',
      });

      expect(paramsOfWhere()).toEqual([
        '2026-11-01',
        InventoryDocumentStatus.DRAFT,
      ]);
    });

    it('returns the summaries the query produced', async () => {
      summaries = [
        {
          supplierId: 'supplier-id',
          supplierName: 'Công ty Thép A',
          returnCount: 3,
          totalQuantity: 21,
        },
      ];

      expect(
        await service.getSummary({
          groupBy: SupplierReturnSummaryGroupBy.SUPPLIER,
        }),
      ).toEqual(summaries);
    });
  });

  describe.each([
    ['status', SupplierReturnSummaryGroupBy.STATUS],
    ['supplier', SupplierReturnSummaryGroupBy.SUPPLIER],
  ] as const)('date validation when grouped by %s', (_label, groupByValue) => {
    it('rejects an end date before the start date with 422 and queries nothing', () => {
      expect(() =>
        service.getSummary({
          groupBy: groupByValue,
          startDate: '2026-11-30',
          endDate: '2026-11-01',
        }),
      ).toThrow(
        expect.objectContaining({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          response: expect.objectContaining({
            errorCode: ErrorCode.V000,
          }) as unknown,
        }) as Error,
      );
      expect(where).not.toHaveBeenCalled();
    });

    it('rejects a date that does not exist on the calendar', () => {
      expect(() =>
        service.getSummary({ groupBy: groupByValue, endDate: '2026-02-30' }),
      ).toThrow(
        expect.objectContaining({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
        }) as Error,
      );
    });
  });
});
