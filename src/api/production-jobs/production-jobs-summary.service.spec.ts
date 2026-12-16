import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { vi } from 'vitest';

import { SUMMARY_DEFAULT_LIMIT } from '../../common/summary/summary.constant.js';
import { OperationType } from '../../database/schemas/index.js';
import { LateProductionJobOperationResDto } from './dto/late-production-job-operation.res.dto.js';
import { ProductionJobItemSummaryResDto } from './dto/production-job-item-summary.res.dto.js';
import { ProductionJobOperationTypeStatResDto } from './dto/production-job-operation-type-stat.res.dto.js';
import { ProductionJobsSummaryService } from './production-jobs-summary.service.js';

// Chỉ phần ánh xạ sang DTO, giới hạn dòng và số điều kiện lọc. Việc đếm, gom nhóm, lọc trạng thái,
// khoảng ngày, SO bị huỷ/từ chối, hạn trễ và `staleDays` chạy trong SQL nên cần DB.

type RecordedCalls = Record<string, unknown[]>;

// `chainable` của test-utils không giữ tham số, còn ở đây cần xem `limit` và `where`.
function recordedChain(result: unknown, calls: RecordedCalls): object {
  return new Proxy(
    {},
    {
      get(_target, method: string) {
        if (method === 'then') {
          return (resolve: (value: unknown) => void) => resolve(result);
        }
        return (...args: unknown[]) => {
          calls[method] = args;
          return recordedChain(result, calls);
        };
      },
    },
  );
}

describe('ProductionJobsSummaryService', () => {
  let service: ProductionJobsSummaryService;
  let calls: RecordedCalls;
  let storedRows: unknown[];

  beforeEach(async () => {
    calls = {};
    storedRows = [];
    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionJobsSummaryService,
        {
          provide: getDrizzleToken(),
          useValue: { select: vi.fn(() => recordedChain(storedRows, calls)) },
        },
      ],
    }).compile();
    service = moduleRef.get(ProductionJobsSummaryService);
  });

  describe('getItemSummary', () => {
    it('answers DTO instances and drops columns the DTO does not expose', async () => {
      storedRows = [
        {
          itemId: 'item-1',
          itemCode: 'TP-1',
          itemName: 'Thành phẩm 1',
          jobCount: 4,
          internalCost: 99,
        },
      ];

      const summaries = await service.getItemSummary({});

      expect(summaries).toHaveLength(1);
      expect(summaries[0]).toBeInstanceOf(ProductionJobItemSummaryResDto);
      expect({ ...summaries[0] }).toEqual({
        itemId: 'item-1',
        itemCode: 'TP-1',
        itemName: 'Thành phẩm 1',
        jobCount: 4,
      });
    });

    it('answers an empty list when no job matches', async () => {
      await expect(service.getItemSummary({})).resolves.toEqual([]);
    });

    it('limits to the default when the request has no limit', async () => {
      await service.getItemSummary({});

      expect(calls.limit).toEqual([SUMMARY_DEFAULT_LIMIT]);
    });

    it('limits to the requested number of rows', async () => {
      await service.getItemSummary({ limit: 5 });

      expect(calls.limit).toEqual([5]);
    });
  });

  describe('getLateOperations', () => {
    it('answers DTO instances and drops columns the DTO does not expose', async () => {
      storedRows = [
        {
          orderCode: 'SO-1',
          jobCode: '26-LSX00001-001',
          operationName: 'Hàn',
          dueDate: '2026-12-01',
          daysOverdue: 5,
          completedQuantity: 2,
          jobQuantity: 10,
          supplierCost: 1,
        },
      ];

      const lateOperations = await service.getLateOperations({});

      expect(lateOperations[0]).toBeInstanceOf(
        LateProductionJobOperationResDto,
      );
      expect({ ...lateOperations[0] }).toEqual({
        orderCode: 'SO-1',
        jobCode: '26-LSX00001-001',
        operationName: 'Hàn',
        dueDate: '2026-12-01',
        daysOverdue: 5,
        completedQuantity: 2,
        jobQuantity: 10,
      });
    });

    it('limits to the default, or to the requested number of rows', async () => {
      await service.getLateOperations({});
      expect(calls.limit).toEqual([SUMMARY_DEFAULT_LIMIT]);

      await service.getLateOperations({ limit: 7 });
      expect(calls.limit).toEqual([7]);
    });

    it('adds the no-recent-report condition only when staleDays is given', () => {
      const conditionsOf = (reqDto: { staleDays?: number }) =>
        (
          service as unknown as {
            lateOperationConditions: (reqDto: object) => unknown[];
          }
        ).lateOperationConditions(reqDto);

      const withoutStaleDays = conditionsOf({});
      const withStaleDays = conditionsOf({ staleDays: 3 });

      expect(withStaleDays).toHaveLength(withoutStaleDays.length + 1);
    });
  });

  describe('getOperationTypeStats', () => {
    it('answers DTO instances and drops columns the DTO does not expose', async () => {
      storedRows = [{ type: 'OUTSOURCE', operationCount: 3, secret: 'x' }];

      const stats = await service.getOperationTypeStats({});

      expect(stats[0]).toBeInstanceOf(ProductionJobOperationTypeStatResDto);
      expect({ ...stats[0] }).toEqual({ type: 'OUTSOURCE', operationCount: 3 });
    });

    it('does not filter when the request has no type', async () => {
      await service.getOperationTypeStats({});

      expect(calls.where).toEqual([undefined]);
    });

    it('filters by the requested type', async () => {
      await service.getOperationTypeStats({ type: OperationType.OUTSOURCE });

      expect(calls.where?.[0]).toBeDefined();
    });
  });
});
