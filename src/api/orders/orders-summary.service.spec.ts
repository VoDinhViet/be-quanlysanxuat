import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { vi } from 'vitest';

import { SummaryMetric } from '../../common/summary/summary.dto.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import { OrderStatus } from '../../database/schemas/index.js';
import { OrderValueGroupBy } from './dto/get-order-value-summary.req.dto.js';
import { OrdersSummaryService } from './orders-summary.service.js';

type Call = { method: string; args: unknown[] };

/**
 * Giả chuỗi truy vấn của Drizzle và ghi lại mọi lệnh gọi để assert câu `where`, `limit`... mà
 * service dựng, vì câu SQL thật chỉ chạy được ở e2e.
 */
function recordingQuery(queryRecords: unknown[], calls: Call[]): unknown {
  return new Proxy(
    {},
    {
      get(_target, method: string) {
        if (method === 'then') {
          return (resolve: (value: unknown[]) => void) => resolve(queryRecords);
        }
        return (...args: unknown[]) => {
          calls.push({ method, args });
          return recordingQuery(queryRecords, calls);
        };
      },
    },
  );
}

describe('OrdersSummaryService', () => {
  let service: OrdersSummaryService;
  let calls: Call[];
  let storedRows: unknown[];
  const dialect = new PgDialect();

  const argsOf = (method: string) =>
    calls.filter((call) => call.method === method).map((call) => call.args[0]);
  const sqlOf = (method: string) =>
    dialect.sqlToQuery(argsOf(method)[0] as SQL);

  beforeEach(async () => {
    calls = [];
    storedRows = [];
    const mockDb = {
      select: vi.fn(() => recordingQuery(storedRows, calls)),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        OrdersSummaryService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(OrdersSummaryService);
  });

  describe('getOrderValueSummary', () => {
    it('groups by month by default and applies no limit', async () => {
      await service.getOrderValueSummary({});

      expect(argsOf('groupBy')).toHaveLength(1);
      expect(argsOf('limit')).toHaveLength(0);
    });

    it('drops REJECTED orders by default when grouping by month', async () => {
      await service.getOrderValueSummary({});

      const query = sqlOf('where');
      expect(query.sql).toContain('<>');
      expect(query.params).toContain(OrderStatus.REJECTED);
    });

    it('keeps REJECTED orders by default when grouping by status', async () => {
      await service.getOrderValueSummary({
        groupBy: OrderValueGroupBy.STATUS,
      });

      expect(sqlOf('where').params).not.toContain(OrderStatus.REJECTED);
    });

    it('does not also exclude REJECTED when one status is filtered', async () => {
      await service.getOrderValueSummary({
        status: OrderStatus.IN_PROGRESS,
      });

      const query = sqlOf('where');
      expect(query.params).toContain(OrderStatus.IN_PROGRESS);
      expect(query.params).not.toContain(OrderStatus.REJECTED);
    });

    it('honours an explicit excludeRejected=false', async () => {
      await service.getOrderValueSummary({ excludeRejected: false });

      expect(sqlOf('where').params).not.toContain(OrderStatus.REJECTED);
    });

    it('honours an explicit excludeRejected=true when grouping by status', async () => {
      await service.getOrderValueSummary({
        groupBy: OrderValueGroupBy.STATUS,
        excludeRejected: true,
      });

      expect(sqlOf('where').params).toContain(OrderStatus.REJECTED);
    });

    it.each([
      OrderValueGroupBy.CUSTOMER,
      OrderValueGroupBy.SALESPERSON,
    ] as const)(
      'limits a %s ranking to 10 groups by default and to the sent limit otherwise',
      async (groupBy) => {
        await service.getOrderValueSummary({ groupBy });
        await service.getOrderValueSummary({ groupBy, limit: 3 });

        expect(argsOf('limit')).toEqual([10, 3]);
      },
    );

    it('ranks by value by default and by order count when metric=count', async () => {
      await service.getOrderValueSummary({
        groupBy: OrderValueGroupBy.CUSTOMER,
      });
      await service.getOrderValueSummary({
        groupBy: OrderValueGroupBy.CUSTOMER,
        metric: SummaryMetric.COUNT,
      });

      const [byValue, byCount] = argsOf('orderBy').map(
        (ordering) => dialect.sqlToQuery(ordering as SQL).sql,
      );
      expect(byValue).toContain('sum(');
      expect(byCount).toContain('count(*)');
    });

    it('filters customers by their period total only for groupBy=customer', async () => {
      await service.getOrderValueSummary({
        groupBy: OrderValueGroupBy.CUSTOMER,
        minTotal: 100,
        maxTotal: 900,
      });

      const having = sqlOf('having');
      expect(having.params).toEqual(expect.arrayContaining([100, 900]));
    });

    it('ignores minTotal and maxTotal for the other groupings', async () => {
      await service.getOrderValueSummary({
        groupBy: OrderValueGroupBy.STATUS,
        minTotal: 100,
        maxTotal: 900,
      });

      expect(argsOf('having')).toHaveLength(0);
      expect(sqlOf('where').params).not.toContain(100);
    });

    it('filters the order date by an inclusive start and end day', async () => {
      await service.getOrderValueSummary({
        startDate: '2026-11-01',
        endDate: '2026-11-30',
      });

      const query = sqlOf('where');
      expect(query.params).toEqual(
        expect.arrayContaining(['2026-11-01', '2026-11-30']),
      );
      expect(query.sql).toContain('>=');
      expect(query.sql).toContain('+ 1');
    });

    it.each([
      ['not a real calendar day', { startDate: '2026-02-30' }],
      [
        'an end before the start',
        { startDate: '2026-11-30', endDate: '2026-11-01' },
      ],
    ] as const)(
      'rejects %s with 422 V000 before querying',
      async (_label, range) => {
        await expect(
          service.getOrderValueSummary(range as never),
        ).rejects.toMatchObject({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          response: { errorCode: ErrorCode.V000 },
        });
        expect(calls).toHaveLength(0);
      },
    );

    it('returns only the exposed fields of each group', async () => {
      storedRows = [
        { month: '2026-11-01', totalValue: 100, orderCount: 2, secret: 'x' },
      ];

      const valueGroups = await service.getOrderValueSummary({});

      expect(JSON.parse(JSON.stringify(valueGroups))).toEqual([
        { month: '2026-11-01', totalValue: 100, orderCount: 2 },
      ]);
    });
  });

  describe('getOrderTopValue', () => {
    it('limits to 10 orders by default and honours the sent limit', async () => {
      await service.getOrderTopValue({});
      await service.getOrderTopValue({ limit: 4 });

      expect(argsOf('limit')).toEqual([10, 4]);
    });

    it('drops REJECTED orders unless a status is filtered or excludeRejected=false', async () => {
      await service.getOrderTopValue({});
      await service.getOrderTopValue({ status: OrderStatus.REJECTED });
      await service.getOrderTopValue({ excludeRejected: false });

      const [byDefault, byStatus, optedOut] = argsOf('where').map(
        (where) => dialect.sqlToQuery(where as SQL).params,
      );
      expect(byDefault).toContain(OrderStatus.REJECTED);
      // Lọc đúng REJECTED thì tham số REJECTED đến từ `eq(status)`, không có điều kiện loại trừ.
      expect(
        byStatus.filter((param) => param === OrderStatus.REJECTED),
      ).toHaveLength(1);
      expect(optedOut).not.toContain(OrderStatus.REJECTED);
    });

    it('bounds each order total in VND between minTotal (>=) and maxTotal (<)', async () => {
      await service.getOrderTopValue({ minTotal: 10, maxTotal: 20 });

      const query = sqlOf('where');
      expect(query.params).toEqual(expect.arrayContaining([10, 20]));
      expect(query.sql).toContain('>=');
      expect(query.sql).toContain('<');
    });

    it('lets a zero minTotal through as a real bound', async () => {
      await service.getOrderTopValue({ minTotal: 0 });

      expect(sqlOf('where').params).toContain(0);
    });

    it('orders by total descending then by code', async () => {
      await service.getOrderTopValue({});

      const [byTotal, byCode] = calls
        .filter((call) => call.method === 'orderBy')
        .flatMap((call) => call.args)
        .map((ordering) => dialect.sqlToQuery(ordering as SQL).sql);
      expect(byTotal).toContain('desc');
      expect(byCode).toContain('asc');
    });
  });

  describe('getOverdueOrders', () => {
    it('defaults to the orders in production, due before today and limited to 20', async () => {
      await service.getOverdueOrders({});

      const query = sqlOf('where');
      expect(query.params).toEqual(
        expect.arrayContaining([
          OrderStatus.AWAITING_PRODUCTION,
          OrderStatus.IN_PROGRESS,
          0,
        ]),
      );
      expect(query.params).not.toContain(OrderStatus.COMPLETED);
      expect(argsOf('limit')).toEqual([20]);
    });

    it('uses the statuses and the due window the caller sent', async () => {
      await service.getOverdueOrders({
        statuses: [OrderStatus.DRAFT],
        dueWithinDays: 7,
        limit: 5,
      });

      const query = sqlOf('where');
      expect(query.params).toEqual(
        expect.arrayContaining([OrderStatus.DRAFT, 7]),
      );
      expect(query.params).not.toContain(OrderStatus.IN_PROGRESS);
      expect(argsOf('limit')).toEqual([5]);
    });

    it('falls back to the default statuses when an empty list is sent', async () => {
      await service.getOverdueOrders({ statuses: [] });

      expect(sqlOf('where').params).toContain(OrderStatus.IN_PROGRESS);
    });

    it('returns the due date as text', async () => {
      storedRows = [
        {
          id: 'i',
          code: 'SO0001',
          customerName: 'KH',
          status: 'IN_PROGRESS',
          dueDate: '2026-11-01',
          extra: 1,
        },
      ];

      const overdueOrders = await service.getOverdueOrders({});

      expect(JSON.parse(JSON.stringify(overdueOrders))).toEqual([
        {
          id: 'i',
          code: 'SO0001',
          customerName: 'KH',
          status: 'IN_PROGRESS',
          dueDate: '2026-11-01',
        },
      ]);
    });
  });

  describe('getOrderProgress', () => {
    it('defaults to the orders in production and a limit of 20', async () => {
      await service.getOrderProgress({});

      const query = sqlOf('where');
      expect(query.params).toEqual(
        expect.arrayContaining([
          OrderStatus.AWAITING_PRODUCTION,
          OrderStatus.IN_PROGRESS,
        ]),
      );
      expect(argsOf('limit')).toEqual([20]);
    });

    it('filters on the one status the caller sent', async () => {
      await service.getOrderProgress({
        status: OrderStatus.COMPLETED,
      });

      const query = sqlOf('where');
      expect(query.params).toContain(OrderStatus.COMPLETED);
      expect(query.params).not.toContain(OrderStatus.IN_PROGRESS);
    });

    it('returns exactly the order code asked for whatever its status', async () => {
      await service.getOrderProgress({
        orderCode: 'SO0001',
        status: OrderStatus.DRAFT,
      });

      const query = sqlOf('where');
      expect(query.params).toContain('SO0001');
      expect(query.params).not.toContain(OrderStatus.DRAFT);
      expect(query.params).not.toContain(OrderStatus.IN_PROGRESS);
    });
  });
});
