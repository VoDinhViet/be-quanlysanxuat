import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { PgDialect } from 'drizzle-orm/pg-core';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  OutsourcingOrderStatus,
  outsourcingOrders,
  OperationType,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { OutsourcingOrdersService } from './outsourcing-orders.service.js';

const orderId = 'outsourcing-order-id';
const userId = 'user-id';
const now = new Date('2026-11-30T05:00:00Z');

const storedOrder = (status: OutsourcingOrderStatus) => ({
  id: orderId,
  status,
});

const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    const exception = error as AppException;
    return {
      status: exception.getStatus(),
      errorCode: (exception.getResponse() as { errorCode?: string }).errorCode,
    };
  }
  throw new Error('expected the call to throw');
};

const ALL_STATUSES = Object.values(OutsourcingOrderStatus);

vi.mock(
  '../production-execution/production-execution.supply-check.query.js',
  () => ({
    assertSupplyIssuedForOrder: vi.fn(),
  }),
);
describe('OutsourcingOrdersService workflow', () => {
  let service: OutsourcingOrdersService;
  let mockDb: { transaction: Mock };
  let tx: { select: Mock; update: Mock };
  let setValues: Mock;
  let whereOfUpdate: Mock;
  // Số dòng UPDATE có điều kiện trả về; rỗng nghĩa là bên kia đã đổi trạng thái trước.
  let updatedOrders: { id: string }[];

  const queueTxSelects = (...selectResults: unknown[]) => {
    for (const selectResult of selectResults) {
      tx.select.mockReturnValueOnce(chainable(selectResult));
    }
  };
  const written = () => (setValues.mock.calls[0] as unknown[])[0];
  const allowedFromStatuses = () => {
    const [condition] = whereOfUpdate.mock.calls[0] as unknown[];
    return new PgDialect().sqlToQuery(condition as never).params.slice(1);
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.useFakeTimers({
      now,
      toFake: ['Date'],
    });
    updatedOrders = [{ id: orderId }];
    whereOfUpdate = vi.fn((): unknown => chainable(updatedOrders));
    setValues = vi.fn(() => ({ where: whereOfUpdate }));
    tx = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
    };
    mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutsourcingOrdersService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(OutsourcingOrdersService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('submitOutsourcingOrder', () => {
    const submit = () => service.submitOutsourcingOrder(orderId, userId);
    const jobItems = [
      { productionJobOperationId: 'job-operation-1', quantity: 10 },
    ];
    // Thứ tự đọc: khoá phiếu, dòng phiếu, rồi chỉ tiêu BOM và SL đã gửi ở phiếu khác.
    const queueSubmittable = (
      status: OutsourcingOrderStatus,
      plannedQuantity: number,
      sentQuantity = 0,
    ) =>
      queueTxSelects(
        [storedOrder(status)],
        jobItems,
        [
          {
            productionJobOperationId: 'job-operation-1',
            operationType: OperationType.OUTSOURCE,
            plannedQuantity,
          },
        ],
        [{ productionJobOperationId: 'job-operation-1', sentQuantity }],
      );

    it('rejects an unknown order with 404 E165', async () => {
      queueTxSelects([]);

      expect(await errorOf(submit())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E165,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it.each(
      ALL_STATUSES.filter(
        (status) =>
          status !== OutsourcingOrderStatus.DRAFT &&
          status !== OutsourcingOrderStatus.REJECTED,
      ),
    )(
      'rejects an order in %s with 409 E098 before reading the lines',
      async (status) => {
        queueTxSelects([storedOrder(status)]);

        expect(await errorOf(submit())).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E098,
        });
        expect(tx.select).toHaveBeenCalledTimes(1);
        expect(tx.update).not.toHaveBeenCalled();
      },
    );

    it('checks the quota again and rejects with 409 E184 when another order took the room since the draft', async () => {
      queueSubmittable(OutsourcingOrderStatus.DRAFT, 10, 1);

      expect(await errorOf(submit())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E184,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it.each([OutsourcingOrderStatus.DRAFT, OutsourcingOrderStatus.REJECTED])(
      'moves an order in %s to PENDING_APPROVAL and clears the earlier rejection',
      async (status) => {
        queueSubmittable(status, 10, 0);

        await submit();

        expect(tx.update).toHaveBeenCalledWith(outsourcingOrders);
        expect(written()).toEqual({
          submittedBy: userId,
          submittedAt: now,
          rejectedBy: null,
          rejectedAt: null,
          rejectionReason: null,
          status: OutsourcingOrderStatus.PENDING_APPROVAL,
        });
        expect(allowedFromStatuses()).toEqual([
          OutsourcingOrderStatus.DRAFT,
          OutsourcingOrderStatus.REJECTED,
        ]);
      },
    );

    it('skips the quota queries for a manual order whose lines have no job operation', async () => {
      queueTxSelects(
        [storedOrder(OutsourcingOrderStatus.DRAFT)],
        [{ productionJobOperationId: null, quantity: 4 }],
      );

      await submit();

      expect(tx.select).toHaveBeenCalledTimes(2);
      expect(written()).toMatchObject({
        status: OutsourcingOrderStatus.PENDING_APPROVAL,
      });
    });

    it('rejects with 409 E098 when a concurrent cancel took the order between the check and the update', async () => {
      queueSubmittable(OutsourcingOrderStatus.DRAFT, 10);
      updatedOrders = [];
      queueTxSelects([{ id: orderId }]);

      expect(await errorOf(submit())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E098,
      });
    });
  });

  describe.each([
    {
      name: 'approveOutsourcingOrder',
      call: () => service.approveOutsourcingOrder(orderId, userId),
      from: [OutsourcingOrderStatus.PENDING_APPROVAL],
      to: OutsourcingOrderStatus.APPROVED,
      stamp: { approvedBy: userId, approvedAt: now },
    },
    {
      name: 'rejectOutsourcingOrder',
      call: () =>
        service.rejectOutsourcingOrder(orderId, { reason: 'Sai SL' }, userId),
      from: [OutsourcingOrderStatus.PENDING_APPROVAL],
      to: OutsourcingOrderStatus.REJECTED,
      stamp: { rejectedBy: userId, rejectedAt: now, rejectionReason: 'Sai SL' },
    },
    {
      name: 'confirmSendOutsourcingOrder',
      call: () => service.confirmSendOutsourcingOrder(orderId, userId),
      from: [OutsourcingOrderStatus.APPROVED],
      to: OutsourcingOrderStatus.SENT,
      stamp: { postedBy: userId, postedAt: now },
    },
  ])('$name', ({ call, from, to, stamp }) => {
    it(`moves the order to ${to} with one conditional update and stamps the caller`, async () => {
      await call();

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      expect(tx.update).toHaveBeenCalledWith(outsourcingOrders);
      expect(written()).toEqual({ ...stamp, status: to });
      expect(allowedFromStatuses()).toEqual(from);
    });

    it('rejects with 409 E098 when the order is no longer in the allowed status', async () => {
      updatedOrders = [];
      queueTxSelects([{ id: orderId }]);

      expect(await errorOf(call())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E098,
      });
    });

    it('rejects an unknown order with 404 E165 instead of E098', async () => {
      updatedOrders = [];
      queueTxSelects([]);

      expect(await errorOf(call())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E165,
      });
    });
  });

  describe('cancelOutsourcingOrder', () => {
    const cancel = () => service.cancelOutsourcingOrder(orderId);

    it('rejects an unknown order with 404 E165', async () => {
      queueTxSelects([]);

      expect(await errorOf(cancel())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E165,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rejects an order that is already cancelled with 409 E098 without looking for receipts', async () => {
      queueTxSelects([storedOrder(OutsourcingOrderStatus.CANCELLED)]);

      expect(await errorOf(cancel())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E098,
      });
      expect(tx.select).toHaveBeenCalledTimes(1);
      expect(tx.update).not.toHaveBeenCalled();
    });

    it.each(
      ALL_STATUSES.filter(
        (status) => status !== OutsourcingOrderStatus.CANCELLED,
      ),
    )(
      'rejects with 409 E169 when an order in %s still has an uncancelled OS-IN',
      async (status) => {
        queueTxSelects([storedOrder(status)], [{ one: 1 }]);

        expect(await errorOf(cancel())).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E169,
        });
        expect(tx.update).not.toHaveBeenCalled();
      },
    );

    it.each(
      ALL_STATUSES.filter(
        (status) => status !== OutsourcingOrderStatus.CANCELLED,
      ),
    )('cancels an order in %s that has no active OS-IN', async (status) => {
      queueTxSelects([storedOrder(status)], []);

      await cancel();

      expect(tx.update).toHaveBeenCalledWith(outsourcingOrders);
      expect(written()).toEqual({ status: OutsourcingOrderStatus.CANCELLED });
    });
  });
});
