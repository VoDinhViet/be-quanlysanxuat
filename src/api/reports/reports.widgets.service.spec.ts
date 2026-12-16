// Nạp `ItemRefResDto` trước để tránh vòng import giữa các DTO của item.
import '../items/dto/item-ref.res.dto.js';
import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { vi } from 'vitest';

import {
  IqcResult,
  OutboundOrderStatus,
  OutsourcingOrderStatus,
  ProductionJobStatus,
  QualityInspectionType,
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

describe('ReportsService dashboard widgets', () => {
  let service: ReportsService;
  const mockDb = { select: vi.fn() };

  const stubSelect = (queryResult: unknown) => {
    const recorded = recordedSelect(queryResult);
    mockDb.select.mockReturnValueOnce(recorded.chain);
    return recorded.calls;
  };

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

  describe('getAlerts', () => {
    it('returns the three counts in the order job, outsourcing order, delivery', async () => {
      stubSelect([{ count: 4 }]);
      stubSelect([{ count: 2 }]);
      stubSelect([{ count: 9 }]);

      const alerts = await service.getAlerts();

      expect(alerts).toEqual({
        jobDueDate: 4,
        outsourcingOrderDueDate: 2,
        upcomingDeliveries: 9,
      });
    });

    it('returns zeros when nothing is late', async () => {
      stubSelect([{ count: 0 }]);
      stubSelect([{ count: 0 }]);
      stubSelect([{ count: 0 }]);

      await expect(service.getAlerts()).resolves.toEqual({
        jobDueDate: 0,
        outsourcingOrderDueDate: 0,
        upcomingDeliveries: 0,
      });
    });

    it('counts jobs late by their order due date, not completed, on live orders', async () => {
      const jobCalls = stubSelect([{ count: 0 }]);
      stubSelect([{ count: 0 }]);
      stubSelect([{ count: 0 }]);

      await service.getAlerts();

      const jobWhere = renderSql(jobCalls.where[0]);
      expect(jobWhere.params).toEqual([ProductionJobStatus.COMPLETED]);
      expect(jobWhere.sql).toContain('"orders"."deleted_at" is null');
      expect(jobWhere.sql).toContain('"orders"."due_date" <');
    });

    it('counts outsourcing orders still out (SENT or PARTIAL) and past the expected return date', async () => {
      stubSelect([{ count: 0 }]);
      const outsourcingCalls = stubSelect([{ count: 0 }]);
      stubSelect([{ count: 0 }]);

      await service.getAlerts();

      const outsourcingWhere = renderSql(outsourcingCalls.where[0]);
      expect(outsourcingWhere.params).toEqual([
        OutsourcingOrderStatus.SENT,
        OutsourcingOrderStatus.PARTIAL,
      ]);
      expect(outsourcingWhere.sql).toContain('"expected_return_date" <');
    });

    it('counts pending-delivery outbound orders due within the next 3 days', async () => {
      stubSelect([{ count: 0 }]);
      stubSelect([{ count: 0 }]);
      const deliveryCalls = stubSelect([{ count: 0 }]);

      await service.getAlerts();

      expect(renderSql(deliveryCalls.where[0]).params).toEqual([
        OutboundOrderStatus.PENDING_DELIVERY,
        3,
      ]);
    });
  });

  describe('getJobDueDate', () => {
    const lateJob = {
      id: 'job-1',
      code: 'JOB-001',
      orderCode: 'SO-001',
      dueDate: new Date('2026-03-01T00:00:00.000Z'),
      status: ProductionJobStatus.IN_PROGRESS,
    };

    it('maps the late jobs to the response shape and drops unknown columns', async () => {
      stubSelect([{ ...lateJob, internalNote: 'must not leak' }]);

      const lateJobs = await service.getJobDueDate();

      expect(lateJobs).toEqual([lateJob]);
    });

    it('returns an empty list when no job is late', async () => {
      stubSelect([]);

      await expect(service.getJobDueDate()).resolves.toEqual([]);
    });

    it('shows the 5 most overdue jobs, oldest due date first', async () => {
      const calls = stubSelect([]);

      await service.getJobDueDate();

      expect(calls.limit).toEqual([5]);
      expect(renderSql(calls.orderBy[0]).sql).toContain(
        '"orders"."due_date" asc',
      );
    });

    it('uses the same late-job rule as the alert count', async () => {
      const listCalls = stubSelect([]);
      const countCalls = stubSelect([{ count: 0 }]);
      stubSelect([{ count: 0 }]);
      stubSelect([{ count: 0 }]);

      await service.getJobDueDate();
      await service.getAlerts();

      expect(renderSql(listCalls.where[0])).toEqual(
        renderSql(countCalls.where[0]),
      );
    });
  });

  describe('getOutsourcingOrderDueDate', () => {
    const lateOrder = {
      id: 'os-1',
      code: 'OS-OUT-001',
      supplierName: 'NCC A',
      expectedReturnDate: new Date('2026-03-02T00:00:00.000Z'),
    };

    it('maps the late outsourcing orders to the response shape and drops unknown columns', async () => {
      stubSelect([{ ...lateOrder, supplierId: 'must not leak' }]);

      const lateOrders = await service.getOutsourcingOrderDueDate();

      expect(lateOrders).toEqual([lateOrder]);
    });

    it('returns an empty list when nothing is late', async () => {
      stubSelect([]);

      await expect(service.getOutsourcingOrderDueDate()).resolves.toEqual([]);
    });

    it('shows the 5 most overdue orders, earliest expected return first', async () => {
      const calls = stubSelect([]);

      await service.getOutsourcingOrderDueDate();

      expect(calls.limit).toEqual([5]);
      expect(renderSql(calls.orderBy[0]).sql).toContain(
        '"outsourcing_orders"."expected_return_date" asc',
      );
    });

    it('uses the same late-order rule as the alert count', async () => {
      const listCalls = stubSelect([]);
      stubSelect([{ count: 0 }]);
      const countCalls = stubSelect([{ count: 0 }]);
      stubSelect([{ count: 0 }]);

      await service.getOutsourcingOrderDueDate();
      await service.getAlerts();

      expect(renderSql(listCalls.where[0])).toEqual(
        renderSql(countCalls.where[0]),
      );
    });
  });

  describe('getQcPassRate', () => {
    it('keeps a null pass rate for a day without inspections of that kind', async () => {
      const day = new Date('2026-03-01T00:00:00.000Z');
      stubSelect([
        { date: day, iqcPassRate: 80, oqcPassRate: null },
        { date: day, iqcPassRate: null, oqcPassRate: 0 },
      ]);

      const passRates = await service.getQcPassRate();

      expect(passRates).toEqual([
        { date: day, iqcPassRate: 80, oqcPassRate: null },
        { date: day, iqcPassRate: null, oqcPassRate: 0 },
      ]);
    });

    it('builds a 7-day window ending today', async () => {
      const calls = stubSelect([]);

      await service.getQcPassRate();

      expect(renderSql(calls.from[0]).params).toEqual([6]);
    });

    it('counts a PASS decision per inspection kind', async () => {
      stubSelect([]);

      await service.getQcPassRate();

      const selectedFields = (
        mockDb.select.mock.calls[0] as unknown[]
      )[0] as Record<string, unknown>;
      expect(renderSql(selectedFields.iqcPassRate).params).toEqual([
        QualityInspectionType.IQC,
        IqcResult.PASS,
        QualityInspectionType.IQC,
      ]);
      expect(renderSql(selectedFields.oqcPassRate).params).toEqual([
        QualityInspectionType.OQC,
        IqcResult.PASS,
        QualityInspectionType.OQC,
      ]);
    });

    it('groups inspections by their Vietnam calendar day, oldest day first', async () => {
      const calls = stubSelect([]);

      await service.getQcPassRate();

      expect(renderSql(calls.leftJoin[1]).sql).toContain(
        "at time zone 'Asia/Ho_Chi_Minh'",
      );
      expect(renderSql(calls.orderBy[0]).sql).toBe('d.day');
    });
  });

  describe('getProductionProgress', () => {
    const progressRow = (counts: Partial<Record<string, number>>) => ({
      total: 0,
      pending: 0,
      inProgress: 0,
      waitingQc: 0,
      waitingDelivery: 0,
      completed: 0,
      ...counts,
    });

    it('always returns the 5 statuses in enum order, with counts and percents', async () => {
      stubSelect([
        progressRow({
          total: 10,
          pending: 1,
          inProgress: 2,
          waitingQc: 3,
          waitingDelivery: 0,
          completed: 4,
        }),
      ]);

      const progress = await service.getProductionProgress({});

      expect(progress).toEqual({
        total: 10,
        breakdown: [
          { status: ProductionJobStatus.PENDING, count: 1, percent: 10 },
          { status: ProductionJobStatus.IN_PROGRESS, count: 2, percent: 20 },
          { status: ProductionJobStatus.WAITING_QC, count: 3, percent: 30 },
          {
            status: ProductionJobStatus.WAITING_DELIVERY,
            count: 0,
            percent: 0,
          },
          { status: ProductionJobStatus.COMPLETED, count: 4, percent: 40 },
        ],
      });
    });

    it('rounds each percent to one decimal place', async () => {
      stubSelect([
        progressRow({ total: 3, pending: 1, inProgress: 2, completed: 0 }),
      ]);

      const progress = await service.getProductionProgress({});

      expect(progress.breakdown.map((entry) => entry.percent)).toEqual([
        33.3, 66.7, 0, 0, 0,
      ]);
    });

    it('returns 0 percent, not NaN, for every status when there are no jobs', async () => {
      stubSelect([progressRow({})]);

      const progress = await service.getProductionProgress({});

      expect(progress.total).toBe(0);
      expect(progress.breakdown).toHaveLength(5);
      expect(progress.breakdown.every((entry) => entry.percent === 0)).toBe(
        true,
      );
    });

    it('filters live orders and does not bound the due date without a range', async () => {
      const calls = stubSelect([progressRow({})]);

      await service.getProductionProgress({});

      const where = renderSql(calls.where[0]);
      expect(where.sql).toContain('"orders"."deleted_at" is null');
      expect(where.params).toEqual([]);
    });

    it('bounds the due date of the source order by the requested range', async () => {
      const startDate = new Date('2026-03-10T00:00:00.000Z');
      const endDate = new Date('2026-03-12T00:00:00.000Z');
      const calls = stubSelect([progressRow({})]);

      await service.getProductionProgress({ startDate, endDate });

      const where = renderSql(calls.where[0]);
      expect(where.sql).toContain('"orders"."due_date" >=');
      expect(where.sql).toContain('"orders"."due_date" <=');
      expect(where.params).toEqual([
        startDate.toISOString(),
        endDate.toISOString(),
      ]);
    });

    it('bounds only one side when only one date is given', async () => {
      const endDate = new Date('2026-03-12T00:00:00.000Z');
      const calls = stubSelect([progressRow({})]);

      await service.getProductionProgress({ endDate });

      const where = renderSql(calls.where[0]);
      expect(where.sql).not.toContain('"orders"."due_date" >=');
      expect(where.params).toEqual([endDate.toISOString()]);
    });
  });
});
