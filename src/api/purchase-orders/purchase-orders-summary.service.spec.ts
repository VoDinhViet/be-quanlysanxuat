import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { PgDialect } from 'drizzle-orm/pg-core';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { PurchaseOrderStatus } from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { PurchaseOrdersSummaryService } from './purchase-orders-summary.service.js';

describe('PurchaseOrdersSummaryService', () => {
  let service: PurchaseOrdersSummaryService;
  let where: Mock;
  let limit: Mock;
  let supplierValues: Record<string, unknown>[];

  const paramsOfWhere = () => {
    const [condition] = where.mock.calls[0] as unknown[];
    return new PgDialect().sqlToQuery(condition as never).params;
  };

  beforeEach(async () => {
    supplierValues = [];
    limit = vi.fn(() => Promise.resolve(supplierValues));
    const orderBy = vi.fn(() => ({ limit }));
    const groupBy = vi.fn(() => ({ orderBy }));
    where = vi.fn(() => ({ groupBy }));
    const secondJoin = { where };
    const firstJoin = { innerJoin: vi.fn(() => secondJoin) };
    const from = vi.fn(() => ({ innerJoin: vi.fn(() => firstJoin) }));
    // The first select builds the order aggregate subquery, the second one reads it
    const mockDb = {
      select: vi.fn((fields: Record<string, unknown>) =>
        'supplierId' in fields ? { from } : chainable({}),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseOrdersSummaryService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(PurchaseOrdersSummaryService);
  });

  describe('getSupplierValueSummary', () => {
    it('adds up ORDERED orders when no status is given', async () => {
      await service.getSupplierValueSummary({});

      expect(paramsOfWhere()).toEqual([PurchaseOrderStatus.ORDERED]);
    });

    it('adds up the requested status instead', async () => {
      await service.getSupplierValueSummary({
        status: PurchaseOrderStatus.CANCELLED,
      });

      expect(paramsOfWhere()).toEqual([PurchaseOrderStatus.CANCELLED]);
    });

    it('filters the order date by the given range, both ends included', async () => {
      await service.getSupplierValueSummary({
        startDate: '2026-11-01',
        endDate: '2026-11-30',
      });

      expect(paramsOfWhere()).toEqual([
        PurchaseOrderStatus.ORDERED,
        '2026-11-01',
        '2026-11-30',
      ]);
    });

    it('rejects an end date before the start date with 422 and queries nothing', () => {
      expect(() =>
        service.getSupplierValueSummary({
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
        service.getSupplierValueSummary({ startDate: '2026-02-30' }),
      ).toThrow(
        expect.objectContaining({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
        }) as Error,
      );
    });

    it('limits to 20 suppliers by default and to the requested limit otherwise', async () => {
      await service.getSupplierValueSummary({});
      await service.getSupplierValueSummary({ limit: 5 });

      expect(limit).toHaveBeenNthCalledWith(1, 20);
      expect(limit).toHaveBeenNthCalledWith(2, 5);
    });

    it('returns the rows the query produced', async () => {
      supplierValues = [
        {
          supplierId: 'supplier-id',
          supplierName: 'Công ty Thép A',
          totalValue: 11500,
          orderCount: 2,
        },
      ];

      expect(await service.getSupplierValueSummary({})).toEqual(supplierValues);
    });
  });
});
