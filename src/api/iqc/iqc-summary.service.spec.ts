import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { vi } from 'vitest';

import {
  QualityInspectionDecision,
  QualityInspectionStatus,
  QualityInspectionType,
} from '../../database/schemas/index.js';
import { IqcInspectionRateGroupBy } from './dto/get-iqc-inspection-rate.req.dto.js';
import {
  DEFAULT_FAIL_RATE_SINCE_DAYS,
  DEFAULT_MIN_INSPECTIONS,
  INSPECTION_RATE_MAX_ROWS,
} from './iqc-summary.constant.js';
import { IqcSummaryService } from './iqc-summary.service.js';

const renderSql = (query: unknown) => new PgDialect().sqlToQuery(query as SQL);

// Ghi lại đối số từng mắt xích của chuỗi select; `limit` là mắt xích cuối nên trả `result`.
function recordedSelect(result: unknown) {
  const calls: Record<string, unknown[]> = {};
  const chain: unknown = new Proxy(
    {},
    {
      get(_target, property) {
        if (property === 'limit') {
          return (...args: unknown[]) => {
            calls.limit = args;
            return Promise.resolve(result);
          };
        }
        return (...args: unknown[]) => {
          calls[String(property)] = args;
          return chain;
        };
      },
    },
  );
  return { select: vi.fn(() => chain), calls };
}

describe('IqcSummaryService', () => {
  let service: IqcSummaryService;
  const mockDb = { execute: vi.fn(), select: vi.fn() };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        IqcSummaryService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = module.get(IqcSummaryService);
  });

  describe('getInspectionRate', () => {
    const executedQuery = () =>
      renderSql((mockDb.execute.mock.calls[0] as unknown[])[0]);

    it('groups by decision by default and returns no extra group field', async () => {
      mockDb.execute.mockResolvedValue([
        { decision: 'PASS', inspectionCount: 8 },
        { decision: 'FAIL', inspectionCount: 2 },
      ]);

      const inspectionRates = await service.getInspectionRate({});

      expect(inspectionRates).toEqual([
        { decision: 'PASS', inspectionCount: 8 },
        { decision: 'FAIL', inspectionCount: 2 },
      ]);
      expect(executedQuery().sql).not.toContain('"groupValue"');
      expect(executedQuery().sql).not.toContain('join');
    });

    it('treats an explicit decision grouping like the default', async () => {
      mockDb.execute.mockResolvedValue([]);

      await service.getInspectionRate({
        groupBy: IqcInspectionRateGroupBy.DECISION,
      });

      expect(executedQuery().sql).not.toContain('"groupValue"');
    });

    it('counts only completed IQC inspections, so OQC rows never leak in', async () => {
      mockDb.execute.mockResolvedValue([]);

      await service.getInspectionRate({});

      expect(executedQuery().params).toEqual([
        QualityInspectionType.IQC,
        QualityInspectionStatus.COMPLETED,
        INSPECTION_RATE_MAX_ROWS,
      ]);
      expect(executedQuery().sql).toContain('WHERE');
    });

    it('caps the result at the hard row limit even without a limit parameter', async () => {
      mockDb.execute.mockResolvedValue([]);

      await service.getInspectionRate({});

      expect(executedQuery().params.at(-1)).toBe(500);
      expect(executedQuery().sql).toMatch(/LIMIT \$\d+$/);
    });

    it('adds the recent-days filter before the limit when sinceDays is given', async () => {
      mockDb.execute.mockResolvedValue([]);

      await service.getInspectionRate({ sinceDays: 30 });

      expect(executedQuery().params).toEqual([
        QualityInspectionType.IQC,
        QualityInspectionStatus.COMPLETED,
        30,
        INSPECTION_RATE_MAX_ROWS,
      ]);
    });

    it('returns the day under `day` and groups, newest day first', async () => {
      mockDb.execute.mockResolvedValue([
        { groupValue: '2026-12-02', decision: 'PASS', inspectionCount: 4 },
        { groupValue: '2026-12-01', decision: null, inspectionCount: 1 },
      ]);

      const inspectionRates = await service.getInspectionRate({
        groupBy: IqcInspectionRateGroupBy.DAY,
      });

      expect(inspectionRates).toEqual([
        { day: '2026-12-02', decision: 'PASS', inspectionCount: 4 },
        { day: '2026-12-01', decision: null, inspectionCount: 1 },
      ]);
      expect(executedQuery().sql).toContain('AS "groupValue"');
      expect(executedQuery().sql).toContain("date_trunc('day'");
      expect(executedQuery().sql).toContain('DESC');
      expect(executedQuery().sql).not.toContain('join');
    });

    it('returns the supplier name under `supplierName` and joins live suppliers only', async () => {
      mockDb.execute.mockResolvedValue([
        { groupValue: 'NCC A', decision: 'FAIL', inspectionCount: 3 },
      ]);

      const inspectionRates = await service.getInspectionRate({
        groupBy: IqcInspectionRateGroupBy.SUPPLIER,
      });

      expect(inspectionRates).toEqual([
        { supplierName: 'NCC A', decision: 'FAIL', inspectionCount: 3 },
      ]);
      expect(executedQuery().sql).toContain('JOIN "suppliers"');
      expect(executedQuery().sql).toContain('"suppliers"."deleted_at" is null');
    });

    it('groups suppliers by id as well as name so two suppliers with one name stay apart', async () => {
      mockDb.execute.mockResolvedValue([]);

      await service.getInspectionRate({
        groupBy: IqcInspectionRateGroupBy.SUPPLIER,
      });

      expect(executedQuery().sql).toContain(
        'GROUP BY "suppliers"."id", "suppliers"."name",',
      );
    });

    it('keeps a missing decision as null', async () => {
      mockDb.execute.mockResolvedValue([
        { decision: null, inspectionCount: 5 },
      ]);

      const [inspectionRate] = await service.getInspectionRate({});

      expect(inspectionRate.decision).toBeNull();
    });
  });

  describe('getSupplierFailRate', () => {
    const supplierFailRates = [
      {
        supplierId: 'supplier-1',
        supplierName: 'NCC A',
        inspectionCount: 10,
        failCount: 3,
        failRate: 30,
      },
    ];

    it('returns what the query selects', async () => {
      const { select } = recordedSelect(supplierFailRates);
      mockDb.select = select;

      await expect(service.getSupplierFailRate({})).resolves.toBe(
        supplierFailRates,
      );
    });

    it('defaults to the last 90 days, at least 3 inspections and 20 suppliers', async () => {
      const { select, calls } = recordedSelect([]);
      mockDb.select = select;

      await service.getSupplierFailRate({});

      expect(DEFAULT_FAIL_RATE_SINCE_DAYS).toBe(90);
      expect(DEFAULT_MIN_INSPECTIONS).toBe(3);
      expect(renderSql(calls.where[0]).params).toEqual([
        QualityInspectionType.IQC,
        QualityInspectionStatus.COMPLETED,
        90,
      ]);
      expect(renderSql(calls.having[0]).params).toEqual([
        3,
        QualityInspectionDecision.FAIL,
      ]);
      expect(calls.limit).toEqual([20]);
    });

    it('takes the window, the minimum sample and the limit from the request', async () => {
      const { select, calls } = recordedSelect([]);
      mockDb.select = select;

      await service.getSupplierFailRate({
        sinceDays: 30,
        minInspections: 10,
        limit: 5,
      });

      expect(renderSql(calls.where[0]).params).toEqual([
        QualityInspectionType.IQC,
        QualityInspectionStatus.COMPLETED,
        30,
      ]);
      expect(renderSql(calls.having[0]).params).toEqual([
        10,
        QualityInspectionDecision.FAIL,
      ]);
      expect(calls.limit).toEqual([5]);
    });

    it('skips soft-deleted suppliers and keeps only suppliers with a FAIL', async () => {
      const { select, calls } = recordedSelect([]);
      mockDb.select = select;

      await service.getSupplierFailRate({});

      expect(renderSql(calls.where[0]).sql).toContain(
        '"suppliers"."deleted_at" is null',
      );
      expect(renderSql(calls.having[0]).sql).toContain('> 0');
    });
  });

  describe('getOpenIqcFailures', () => {
    const openFailures = [
      {
        id: 'iqc-1',
        inspectionNo: 'IQC-2026-00001',
        inspectionType: 'IQC',
        itemCode: 'VT-1',
        quantity: 10,
        status: 'PENDING',
        ageDays: 12,
      },
    ];

    it('returns what the query selects', async () => {
      const { select } = recordedSelect(openFailures);
      mockDb.select = select;

      await expect(service.getOpenIqcFailures({})).resolves.toBe(openFailures);
    });

    it('looks at IQC failures that are not cancelled, with a default age of 0 and limit of 20', async () => {
      const { select, calls } = recordedSelect([]);
      mockDb.select = select;

      await service.getOpenIqcFailures({});

      expect(renderSql(calls.where[0]).params).toEqual([
        QualityInspectionType.IQC,
        QualityInspectionDecision.FAIL,
        QualityInspectionStatus.CANCELLED,
        QualityInspectionStatus.COMPLETED,
        0,
      ]);
      expect(calls.limit).toEqual([20]);
    });

    it('keeps inspections that are unfinished or finished without a disposition', async () => {
      const { select, calls } = recordedSelect([]);
      mockDb.select = select;

      await service.getOpenIqcFailures({});

      const { sql: whereSql } = renderSql(calls.where[0]);
      expect(whereSql).toContain('"quality_inspections"."status" <> $4');
      expect(whereSql).toContain('"quality_inspections"."disposition" is null');
      expect(whereSql).toContain(' or ');
    });

    it('takes the minimum age and the limit from the request', async () => {
      const { select, calls } = recordedSelect([]);
      mockDb.select = select;

      await service.getOpenIqcFailures({ minAgeDays: 7, limit: 50 });

      expect(renderSql(calls.where[0]).params.at(-1)).toBe(7);
      expect(calls.limit).toEqual([50]);
    });

    it('keeps a minimum age of 0 instead of falling back', async () => {
      const { select, calls } = recordedSelect([]);
      mockDb.select = select;

      await service.getOpenIqcFailures({ minAgeDays: 0 });

      expect(renderSql(calls.where[0]).params.at(-1)).toBe(0);
    });
  });
});
