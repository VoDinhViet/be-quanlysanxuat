import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { AppException } from '../../exceptions/app.exception.js';
import { ProductionOrdersSummaryService } from './production-orders-summary.service.js';

// Phần lọc, nối và đếm nằm trong câu SQL nên không test được ở đây (cần DB); spec này chỉ kiểm
// trần `limit`, kiểm khoảng ngày trước khi chạy query và dạng kết quả trả về.
describe('ProductionOrdersSummaryService', () => {
  let service: ProductionOrdersSummaryService;
  let limitArguments: unknown[];
  let mockDb: { select: Mock };

  const queueSelect = (selected: unknown[]) => {
    const chain: Record<string, unknown> = {};
    for (const step of ['from', 'innerJoin', 'where', 'groupBy', 'orderBy']) {
      chain[step] = vi.fn(() => chain);
    }
    chain.limit = vi.fn((limit: unknown) => {
      limitArguments.push(limit);
      return chain;
    });
    chain.then = (resolve: (value: unknown[]) => void) => resolve(selected);
    mockDb.select.mockReturnValueOnce(chain);
  };

  beforeEach(async () => {
    limitArguments = [];
    mockDb = { select: vi.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        ProductionOrdersSummaryService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(ProductionOrdersSummaryService);
  });

  const statusOf = async (promise: Promise<unknown>) => {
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

  describe('getOpenProductionOrders', () => {
    it('limits the list to 20 LSX by default', async () => {
      queueSelect([]);

      await service.getOpenProductionOrders({});

      expect(limitArguments).toEqual([20]);
    });

    it('uses the limit sent by the caller', async () => {
      queueSelect([]);

      await service.getOpenProductionOrders({ limit: 7 });

      expect(limitArguments).toEqual([7]);
    });

    it('returns only the public fields of each open LSX', async () => {
      queueSelect([
        {
          id: 'production-order-1',
          code: 'LSX0001',
          orderCode: 'SO-1',
          status: 'PENDING',
          orderId: 'hidden',
        },
        {
          id: 'production-order-2',
          code: 'LSX0002',
          orderCode: 'SO-2',
          status: 'APPROVED',
        },
      ]);

      const openProductionOrders = await service.getOpenProductionOrders({});

      expect(openProductionOrders).toEqual([
        {
          id: 'production-order-1',
          code: 'LSX0001',
          orderCode: 'SO-1',
          status: 'PENDING',
        },
        {
          id: 'production-order-2',
          code: 'LSX0002',
          orderCode: 'SO-2',
          status: 'APPROVED',
        },
      ]);
    });
  });

  describe('getProductionOrderStatusStats', () => {
    it('returns the count of LSX per status as the query ordered them', async () => {
      queueSelect([
        { status: 'APPROVED', productionOrderCount: 5 },
        { status: 'PENDING', productionOrderCount: 2 },
      ]);

      const statusStats = await service.getProductionOrderStatusStats({
        startDate: '2026-11-01',
        endDate: '2026-11-30',
      });

      expect(statusStats).toEqual([
        { status: 'APPROVED', productionOrderCount: 5 },
        { status: 'PENDING', productionOrderCount: 2 },
      ]);
    });

    it('accepts a request without a date range', async () => {
      queueSelect([]);

      await expect(service.getProductionOrderStatusStats({})).resolves.toEqual(
        [],
      );
    });

    it('rejects an end date before the start date with 422 V000', async () => {
      // Câu select đã dựng xong khi điều kiện ngày được kiểm, nên cần một chuỗi để dựng.
      queueSelect([]);
      await expect(
        statusOf(
          service.getProductionOrderStatusStats({
            startDate: '2026-11-30',
            endDate: '2026-11-01',
          }),
        ),
      ).resolves.toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.V000,
      });
    });

    it.each([
      ['startDate', { startDate: '2026-02-30' }],
      ['endDate', { endDate: '2026-13-01' }],
    ])(
      'rejects a %s that is not a real calendar date with 422 V000',
      async (_field, range) => {
        queueSelect([]);
        await expect(
          statusOf(service.getProductionOrderStatusStats(range)),
        ).resolves.toEqual({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errorCode: ErrorCode.V000,
        });
      },
    );
  });
});
