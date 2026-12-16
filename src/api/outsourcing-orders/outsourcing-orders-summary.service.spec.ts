import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { PgDialect } from 'drizzle-orm/pg-core';
import { vi, type Mock } from 'vitest';

import { SUMMARY_DEFAULT_LIMIT } from '../../common/summary/summary.constant.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { OutsourcingOrderStatus } from '../../database/schemas/index.js';
import { OutsourcingOrderSummaryGroupBy } from './dto/get-outsourcing-order-summary.req.dto.js';
import { OUTSOURCING_AWAITING_RETURN_STATUSES } from './outsourcing-orders.constant.js';
import { OutsourcingOrdersSummaryService } from './outsourcing-orders-summary.service.js';

describe('OutsourcingOrdersSummaryService', () => {
  let service: OutsourcingOrdersSummaryService;
  let innerJoin: Mock;
  let where: Mock;
  let limit: Mock;
  let storedSummaries: Record<string, unknown>[];

  const paramsOfWhere = () => {
    const [condition] = where.mock.calls[0] as unknown[];
    return new PgDialect().sqlToQuery(condition as never).params;
  };

  beforeEach(async () => {
    storedSummaries = [];
    limit = vi.fn(() => Promise.resolve(storedSummaries));
    const orderBy = vi.fn(() => ({ limit }));
    const groupBy = vi.fn(() => ({ orderBy }));
    where = vi.fn(() => ({ groupBy, orderBy }));
    innerJoin = vi.fn(() => ({ where }));
    const from = vi.fn(() => ({ where, innerJoin }));
    const mockDb = { select: vi.fn(() => ({ from })) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutsourcingOrdersSummaryService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(OutsourcingOrdersSummaryService);
  });

  describe('getOrderSummary', () => {
    it('groups by status by default, without joining suppliers, and limits to the default', async () => {
      await service.getOrderSummary({});

      expect(innerJoin).not.toHaveBeenCalled();
      expect(limit).toHaveBeenCalledWith(SUMMARY_DEFAULT_LIMIT);
    });

    it('joins suppliers when grouping by supplier', async () => {
      await service.getOrderSummary({
        groupBy: OutsourcingOrderSummaryGroupBy.SUPPLIER,
        limit: 3,
      });

      expect(innerJoin).toHaveBeenCalledTimes(1);
      expect(limit).toHaveBeenCalledWith(3);
    });

    it('adds no condition when no range and no status are given', async () => {
      await service.getOrderSummary({});

      expect(where).toHaveBeenCalledWith(undefined);
    });

    it('filters the creation date by the given range and the status as text', async () => {
      await service.getOrderSummary({
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        status: OutsourcingOrderStatus.SENT,
      });

      expect(paramsOfWhere()).toEqual([
        '2026-11-01',
        '2026-11-30',
        OutsourcingOrderStatus.SENT,
      ]);
    });

    it('rejects an end date before the start date with 422 and queries nothing', async () => {
      await expect(
        service.getOrderSummary({
          startDate: '2026-11-30',
          endDate: '2026-11-01',
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        response: { errorCode: ErrorCode.V000 },
      });
      expect(where).not.toHaveBeenCalled();
    });

    it('answers the counts it read, keeping only the exposed fields', async () => {
      storedSummaries = [{ status: 'SENT', orderCount: 4, internalNote: 'ẩn' }];

      const summaries = await service.getOrderSummary({});

      expect(summaries).toEqual([{ status: 'SENT', orderCount: 4 }]);
    });
  });

  describe('getOverdueOrders', () => {
    it('only looks at orders still waiting for goods: SENT, PARTIAL and WAITING_QC', async () => {
      await service.getOverdueOrders({});

      expect(paramsOfWhere()).toEqual([
        OutsourcingOrderStatus.SENT,
        OutsourcingOrderStatus.PARTIAL,
        OutsourcingOrderStatus.WAITING_QC,
      ]);
      expect(OUTSOURCING_AWAITING_RETURN_STATUSES).toEqual([
        OutsourcingOrderStatus.SENT,
        OutsourcingOrderStatus.PARTIAL,
        OutsourcingOrderStatus.WAITING_QC,
      ]);
    });

    it('limits to the default and to the requested number of orders', async () => {
      await service.getOverdueOrders({});
      await service.getOverdueOrders({ limit: 2 });

      expect(limit).toHaveBeenNthCalledWith(1, SUMMARY_DEFAULT_LIMIT);
      expect(limit).toHaveBeenNthCalledWith(2, 2);
    });
  });
});
