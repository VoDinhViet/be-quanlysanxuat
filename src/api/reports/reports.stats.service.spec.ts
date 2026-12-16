// Nạp `ItemRefResDto` trước để tránh vòng import giữa các DTO của item.
import '../items/dto/item-ref.res.dto.js';
import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { vi } from 'vitest';

import { exclusiveEndOfDay, startOfVnDay } from '../../common/utils/time.js';
import {
  OrderStatus,
  QualityInspectionStatus,
  QualityInspectionType,
  ProductionJobStatus,
} from '../../database/schemas/index.js';
import { PermissionsService } from '../auth/permissions.service.js';
import { OperationAccessService } from '../operations/operation-access.service.js';
import { ProductionExecutionService } from '../production-execution/production-execution.service.js';
import { ReportsService } from './reports.service.js';

// `ProductionExecutionService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../production-execution/production-execution.service.js', () => ({
  ProductionExecutionService: class {},
}));

const renderSql = (query: unknown) => new PgDialect().sqlToQuery(query as SQL);

// Ghi lại đối số từng mắt xích của chuỗi select; chuỗi await được ở bất kỳ mắt xích nào.
function recordedSelect(queryResult: unknown) {
  const calls: Record<string, unknown[]> = {};
  const chain: unknown = new Proxy(
    {},
    {
      get(_target, property) {
        if (property === 'then') {
          return (resolve: (value: unknown) => void) => resolve(queryResult);
        }
        return (...args: unknown[]) => {
          calls[String(property)] = args;
          return chain;
        };
      },
    },
  );
  return { chain, calls };
}

describe('ReportsService stats', () => {
  let service: ReportsService;
  const mockDb = { select: vi.fn() };

  // `getStats` chạy 3 query song song theo thứ tự đơn hàng, Job, QC: mỗi lần `select` trả một chuỗi riêng.
  function stubStatsQueries(options: {
    ordersRow?: Record<string, unknown>;
    jobsRow?: Record<string, unknown>;
    qcRow?: Record<string, unknown>;
  }) {
    const orderQueries = recordedSelect([
      options.ordersRow ?? {
        runningOrders: 0,
        runningOrdersTrendPercent: null,
        orderDueDate: 0,
        orderDueDateTrendCount: 0,
        upcomingDueOrders: 0,
      },
    ]);
    const jobQueries = recordedSelect([
      options.jobsRow ?? { runningJobs: 0, runningJobsTrendCount: 0 },
    ]);
    const qcQueries = recordedSelect([
      options.qcRow ?? { jobsWaitingQc: 0, jobsWaitingQcTrendCount: 0 },
    ]);
    mockDb.select
      .mockReturnValueOnce(orderQueries.chain)
      .mockReturnValueOnce(jobQueries.chain)
      .mockReturnValueOnce(qcQueries.chain);
    return { orderQueries, jobQueries, qcQueries };
  }

  const selectedField = (queryIndex: number, field: string) =>
    renderSql(
      (
        (mockDb.select.mock.calls[queryIndex] as unknown[])[0] as Record<
          string,
          unknown
        >
      )[field],
    );

  beforeEach(async () => {
    vi.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        ReportsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PermissionsService, useValue: {} },
        { provide: OperationAccessService, useValue: {} },
        { provide: ProductionExecutionService, useValue: {} },
      ],
    }).compile();
    service = module.get(ReportsService);
  });

  describe('getStats without a date range', () => {
    const ordersRow = {
      runningOrders: 12,
      runningOrdersTrendPercent: 20,
      orderDueDate: 4,
      orderDueDateTrendCount: 1,
      upcomingDueOrders: 3,
    };
    const jobsRow = { runningJobs: 7, runningJobsTrendCount: 2 };
    const qcRow = { jobsWaitingQc: 5, jobsWaitingQcTrendCount: -1 };

    it('merges the order, job and QC figures with every trend and the 3-day window', async () => {
      stubStatsQueries({ ordersRow, jobsRow, qcRow });

      const stats = await service.getStats({});

      expect(stats).toEqual({
        ...ordersRow,
        upcomingDueWindowDays: 3,
        ...jobsRow,
        ...qcRow,
      });
    });

    it('keeps a null order trend (no running orders a week ago)', async () => {
      stubStatsQueries({
        ordersRow: { ...ordersRow, runningOrdersTrendPercent: null },
        jobsRow,
        qcRow,
      });

      const stats = await service.getStats({});

      expect(stats.runningOrdersTrendPercent).toBeNull();
      expect(stats.upcomingDueWindowDays).toBe(3);
    });

    it('runs one query per domain and nothing else', async () => {
      stubStatsQueries({});

      await service.getStats({});

      expect(mockDb.select).toHaveBeenCalledTimes(3);
    });

    it('counts upcoming orders in the fixed 3-day window and filters nothing by date', async () => {
      stubStatsQueries({});

      await service.getStats({});

      expect(selectedField(0, 'upcomingDueOrders').params).toEqual([
        OrderStatus.AWAITING_PRODUCTION,
        OrderStatus.IN_PROGRESS,
        3,
      ]);
      expect(selectedField(0, 'runningOrders').params).toEqual([
        OrderStatus.AWAITING_PRODUCTION,
        OrderStatus.IN_PROGRESS,
      ]);
    });

    it('reads only live orders', async () => {
      const { orderQueries } = stubStatsQueries({});

      await service.getStats({});

      expect(renderSql(orderQueries.calls.where[0]).sql).toContain(
        '"orders"."deleted_at" is null',
      );
    });

    it('counts running jobs as IN_PROGRESS and OQC waiting jobs as DRAFT OQC inspections', async () => {
      stubStatsQueries({});

      await service.getStats({});

      expect(selectedField(1, 'runningJobs').params).toEqual([
        ProductionJobStatus.IN_PROGRESS,
      ]);
      expect(selectedField(2, 'jobsWaitingQc').params).toEqual([
        QualityInspectionType.OQC,
        QualityInspectionStatus.DRAFT,
      ]);
    });
  });

  describe('getStats with a date range', () => {
    const startDate = new Date('2026-03-10T00:00:00.000Z');
    const endDate = new Date('2026-03-12T00:00:00.000Z');
    const ordersRow = {
      runningOrders: 2,
      runningOrdersTrendPercent: 50,
      orderDueDate: 1,
      orderDueDateTrendCount: 1,
      upcomingDueOrders: 1,
    };
    const jobsRow = { runningJobs: 3, runningJobsTrendCount: 2 };
    const qcRow = { jobsWaitingQc: 4, jobsWaitingQcTrendCount: 1 };

    it.each([
      ['both dates', { startDate, endDate }],
      ['only startDate', { startDate }],
      ['only endDate', { endDate }],
    ])('nulls every trend and window field with %s', async (_label, range) => {
      stubStatsQueries({ ordersRow, jobsRow, qcRow });

      const stats = await service.getStats(range);

      expect(stats).toEqual({
        runningOrders: 2,
        runningOrdersTrendPercent: null,
        orderDueDate: 1,
        orderDueDateTrendCount: null,
        upcomingDueOrders: 1,
        upcomingDueWindowDays: null,
        runningJobs: 3,
        runningJobsTrendCount: null,
        jobsWaitingQc: 4,
        jobsWaitingQcTrendCount: null,
      });
    });

    it('bounds the approval time of running orders by VN day start and the next VN day start', async () => {
      stubStatsQueries({});

      await service.getStats({ startDate, endDate });

      expect(selectedField(0, 'runningOrders').params).toEqual([
        OrderStatus.AWAITING_PRODUCTION,
        OrderStatus.IN_PROGRESS,
        startOfVnDay(startDate).toISOString(),
        exclusiveEndOfDay(endDate).toISOString(),
      ]);
    });

    it('drops the 3-day window and uses the range for upcoming orders', async () => {
      stubStatsQueries({});

      await service.getStats({ startDate, endDate });

      expect(selectedField(0, 'upcomingDueOrders').params).not.toContain(3);
    });

    it('bounds the start time of running jobs and the creation time of OQC inspections', async () => {
      stubStatsQueries({});

      await service.getStats({ startDate, endDate });

      expect(selectedField(1, 'runningJobs').params).toEqual([
        ProductionJobStatus.IN_PROGRESS,
        startOfVnDay(startDate).toISOString(),
        exclusiveEndOfDay(endDate).toISOString(),
      ]);
      expect(selectedField(2, 'jobsWaitingQc').params).toEqual([
        QualityInspectionType.OQC,
        QualityInspectionStatus.DRAFT,
        startOfVnDay(startDate).toISOString(),
        exclusiveEndOfDay(endDate).toISOString(),
      ]);
    });
  });
});
