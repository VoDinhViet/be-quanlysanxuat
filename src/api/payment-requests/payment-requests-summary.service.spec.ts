import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PgDialect } from 'drizzle-orm/pg-core';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import { AppException } from '../../exceptions/app.exception';
import { PaymentRequestsSummaryService } from './payment-requests-summary.service';

describe('PaymentRequestsSummaryService', () => {
  let service: PaymentRequestsSummaryService;
  let overdueWhere: jest.Mock;
  let overdueLimit: jest.Mock;
  let summaryWhere: jest.Mock;
  let overduePaymentRequests: Record<string, unknown>[];
  let valueSummaries: Record<string, unknown>[];

  const paramsOf = (where: jest.Mock) => {
    const [condition] = where.mock.calls[0] as unknown[];
    return new PgDialect().sqlToQuery(condition as never).params;
  };

  beforeEach(async () => {
    overduePaymentRequests = [];
    valueSummaries = [];
    overdueLimit = jest.fn(() => Promise.resolve(overduePaymentRequests));
    const overdueOrderBy = jest.fn(() => ({ limit: overdueLimit }));
    overdueWhere = jest.fn(() => ({ orderBy: overdueOrderBy }));
    const innerJoin = jest.fn();
    innerJoin.mockReturnValue({ innerJoin, where: overdueWhere });

    const summaryOrderBy = jest.fn(() => Promise.resolve(valueSummaries));
    const groupBy = jest.fn(() => ({ orderBy: summaryOrderBy }));
    summaryWhere = jest.fn(() => ({ groupBy }));

    const mockDb = {
      select: jest.fn((fields: Record<string, unknown>) =>
        'daysOverdue' in fields
          ? { from: () => ({ innerJoin }) }
          : { from: () => ({ where: summaryWhere }) },
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PaymentRequestsSummaryService,
        { provide: DRIZZLE, useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(PaymentRequestsSummaryService);
  });

  describe('getOverduePaymentRequests', () => {
    it('looks only at the open statuses, never PAID or CANCELLED', async () => {
      await service.getOverduePaymentRequests({});

      expect(paramsOf(overdueWhere)).toEqual(['DRAFT', 'PENDING', 'REJECTED']);
    });

    it('limits to 20 requests by default and to the requested limit otherwise', async () => {
      await service.getOverduePaymentRequests({});
      await service.getOverduePaymentRequests({ limit: 5 });

      expect(overdueLimit).toHaveBeenNthCalledWith(1, 20);
      expect(overdueLimit).toHaveBeenNthCalledWith(2, 5);
    });

    it('returns what the query returns', async () => {
      overduePaymentRequests = [
        {
          id: 'payment-request-id',
          code: 'YCTT-00001',
          supplierName: 'Nhà cung cấp A',
          dueDate: '2026-11-01',
          daysOverdue: 29,
          requestedAmount: 16000,
        },
      ];

      const overdue = await service.getOverduePaymentRequests({});

      expect(overdue).toEqual(overduePaymentRequests);
    });
  });

  describe('getValueSummary', () => {
    it('sums every status when no filter is given', async () => {
      await service.getValueSummary({});

      expect(summaryWhere).toHaveBeenCalledWith(undefined);
    });

    it('filters by status and by the inclusive date range', async () => {
      await service.getValueSummary({
        status: 'PAID' as never,
        startDate: '2026-11-01',
        endDate: '2026-11-30',
      });

      expect(paramsOf(summaryWhere)).toEqual(
        expect.arrayContaining(['2026-11-01', '2026-11-30', 'PAID']),
      );
    });

    it('returns the grouped rows', async () => {
      valueSummaries = [{ status: 'PAID', requestCount: 2, totalValue: 30000 }];

      expect(await service.getValueSummary({})).toEqual(valueSummaries);
    });

    it.each([
      [{ startDate: '2026-02-30' }],
      [{ endDate: '0000-01-01' }],
      [{ startDate: '2026-12-02', endDate: '2026-12-01' }],
    ])('rejects the impossible range %j with 422 V000', (range) => {
      let thrown: unknown;
      try {
        void service.getValueSummary(range);
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(AppException);
      expect((thrown as AppException).getStatus()).toBe(
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
      expect((thrown as AppException).getResponse()).toMatchObject({
        errorCode: ErrorCode.V000,
      });
      expect(summaryWhere).not.toHaveBeenCalled();
    });
  });
});
