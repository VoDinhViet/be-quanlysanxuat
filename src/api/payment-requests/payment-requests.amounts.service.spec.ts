import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { PgDialect } from 'drizzle-orm/pg-core';
import { vi, type Mock } from 'vitest';

import { formatDecimal } from '../../common/utils/decimal.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  Currency,
  PaymentRequestLogAction,
  paymentRequestItems,
  paymentRequestLogs,
  PaymentRequestStatus,
  paymentRequests,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { PaymentRequestItemsService } from './payment-request-items.service.js';
import { PaymentRequestsService } from './payment-requests.service.js';

const paymentRequestId = 'payment-request-id';
const purchaseOrderId = 'purchase-order-id';
const otherRequestId = 'other-payment-request-id';
const userId = 'user-id';

describe('PaymentRequestsService amounts', () => {
  let service: PaymentRequestsService;
  let tx: {
    select: Mock;
    selectDistinct: Mock;
    update: Mock;
    insert: Mock;
    delete: Mock;
  };
  let setValues: Mock;
  let returning: Mock;
  let insertedValues: Mock;
  let deleteWhere: Mock;
  let refreshTotals: Mock;

  const errorOf = async (promise: Promise<unknown>) => {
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
  const argOf = (mock: Mock, callIndex = 0) =>
    (mock.mock.calls[callIndex] as unknown[])[0];
  const noWrites = () => {
    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.insert).not.toHaveBeenCalled();
  };
  const queueSelects = (...selectResults: unknown[]) => {
    for (const selectResult of selectResults) {
      tx.select.mockReturnValueOnce(chainable(selectResult));
    }
  };

  beforeEach(async () => {
    returning = vi.fn(() => Promise.resolve([{ id: paymentRequestId }]));
    setValues = vi.fn(() => ({ where: () => ({ returning }) }));
    insertedValues = vi.fn(() => Promise.resolve(undefined));
    deleteWhere = vi.fn(() => Promise.resolve(undefined));
    refreshTotals = vi.fn(() => Promise.resolve());
    tx = {
      select: vi.fn(),
      selectDistinct: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
      insert: vi.fn(() => ({ values: insertedValues })),
      delete: vi.fn(() => ({ where: deleteWhere })),
    };
    const mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        PaymentRequestsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles: vi.fn() } },
        {
          provide: PaymentRequestItemsService,
          useValue: { refreshTotals },
        },
      ],
    }).compile();
    service = moduleRef.get(PaymentRequestsService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('updatePaymentRequestExtraCost', () => {
    const update = (extraCost?: number, extraCostNote?: string | null) =>
      service.updatePaymentRequestExtraCost(
        paymentRequestId,
        { extraCost, extraCostNote },
        userId,
      );

    // Thứ tự `select`: khoá YCTT, rồi tổng tiền các dòng của phiếu.
    const stubRequest = (
      itemsAmount = 10000,
      overrides: Record<string, unknown> = {},
    ) =>
      queueSelects(
        [
          {
            status: PaymentRequestStatus.DRAFT,
            currency: Currency.VND,
            ...overrides,
          },
        ],
        [{ itemsAmount }],
      );

    it('rejects an unknown request with 404 E157 and writes nothing', async () => {
      queueSelects([]);

      expect(await errorOf(update(100))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E157,
      });
      noWrites();
    });

    it.each([
      PaymentRequestStatus.PENDING,
      PaymentRequestStatus.PAID,
      PaymentRequestStatus.CANCELLED,
    ])(
      'rejects a %s request with 409 E158 before any amount is read',
      async (status) => {
        stubRequest(10000, { status });

        expect(await errorOf(update(100))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E158,
        });
        expect(tx.select).toHaveBeenCalledTimes(1);
        noWrites();
      },
    );

    it.each([PaymentRequestStatus.DRAFT, PaymentRequestStatus.REJECTED])(
      'on a %s request adds the extra cost to the sum of its lines',
      async (status) => {
        stubRequest(10000, { status });

        await update(2500, '  Phí bốc dỡ  ');

        expect(tx.update).toHaveBeenCalledWith(paymentRequests);
        expect(argOf(setValues)).toEqual({
          extraCost: 2500,
          extraCostNote: 'Phí bốc dỡ',
          requestedAmount: 12500,
        });
        expect(argOf(insertedValues)).toEqual({
          paymentRequestId,
          action: PaymentRequestLogAction.EXTRA_COST_UPDATED,
          content: `Cập nhật chi phí phát sinh: ${formatDecimal(2500)} đ (Phí bốc dỡ)`,
          performedBy: userId,
        });
        expect(tx.insert).toHaveBeenCalledWith(paymentRequestLogs);
      },
    );

    it('treats a missing extra cost as zero and a blank note as none', async () => {
      stubRequest(16000);

      await update(undefined, '   ');

      expect(argOf(setValues)).toEqual({
        extraCost: 0,
        extraCostNote: null,
        requestedAmount: 16000,
      });
      expect((argOf(insertedValues) as { content: string }).content).toBe(
        `Cập nhật chi phí phát sinh: ${formatDecimal(0)} đ`,
      );
    });

    it('lowers the amount with a negative extra cost', async () => {
      stubRequest(16000);

      await update(-1000);

      expect(argOf(setValues)).toMatchObject({
        extraCost: -1000,
        requestedAmount: 15000,
      });
    });

    it('rounds the requested amount to cents', async () => {
      stubRequest(16000);

      await update(0.126);

      expect(argOf(setValues)).toMatchObject({ requestedAmount: 16000.13 });
    });

    it('refuses a deduction that would push the amount below zero with 422 E328', async () => {
      stubRequest(16000);

      expect(await errorOf(update(-16001))).toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E328,
      });
      noWrites();
    });

    it('accepts a deduction that brings the amount to exactly zero', async () => {
      stubRequest(16000);

      await update(-16000);

      expect(argOf(setValues)).toMatchObject({ requestedAmount: 0 });
    });

    it('loses a race against send with 409 E158 and writes no log', async () => {
      stubRequest();
      returning.mockResolvedValueOnce([]);

      expect(await errorOf(update(100))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E158,
      });
      expect(tx.insert).not.toHaveBeenCalled();
    });
  });

  describe('releaseOrder', () => {
    const release = (reason = 'Đơn mua bị hủy') =>
      service.releaseOrder(tx as never, purchaseOrderId, userId, reason);
    const orderRequests = (
      ...requests: { id: string; status: PaymentRequestStatus }[]
    ) => tx.selectDistinct.mockReturnValueOnce(chainable(requests));
    const request = (
      status: PaymentRequestStatus,
      id: string = paymentRequestId,
    ) => ({ id, status });

    it('does nothing when the order is in no live payment request', async () => {
      orderRequests();

      await release();

      noWrites();
      expect(tx.delete).not.toHaveBeenCalled();
    });

    it('refuses with 409 E284 when any request of the order is paid', async () => {
      orderRequests(
        request(PaymentRequestStatus.DRAFT, otherRequestId),
        request(PaymentRequestStatus.PAID),
      );

      expect(await errorOf(release())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E284,
      });
      noWrites();
      expect(tx.delete).not.toHaveBeenCalled();
    });

    it.each([
      PaymentRequestStatus.DRAFT,
      PaymentRequestStatus.PENDING,
      PaymentRequestStatus.REJECTED,
    ])(
      'cancels a %s request that holds only this order, keeping its lines',
      async (status) => {
        orderRequests(request(status));
        queueSelects([]);

        await release('Phiếu nhập bị hủy');

        expect(argOf(setValues)).toEqual({
          status: PaymentRequestStatus.CANCELLED,
          cancelledBy: userId,
          cancelledAt: expect.any(Date) as Date,
          cancellationReason: 'Phiếu nhập bị hủy',
        });
        expect(argOf(insertedValues)).toEqual({
          paymentRequestId,
          action: PaymentRequestLogAction.CANCELLED,
          content: 'Hủy yêu cầu — lý do: Phiếu nhập bị hủy',
          performedBy: userId,
        });
        expect(tx.delete).not.toHaveBeenCalled();
        expect(refreshTotals).not.toHaveBeenCalled();
      },
    );

    it('refuses with 409 E317 a pending request that also holds other orders', async () => {
      orderRequests(request(PaymentRequestStatus.PENDING));
      queueSelects([{ id: 'other-order-line-id' }]);

      expect(await errorOf(release())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E317,
      });
      noWrites();
      expect(tx.delete).not.toHaveBeenCalled();
    });

    it.each([PaymentRequestStatus.DRAFT, PaymentRequestStatus.REJECTED])(
      'on a %s request shared with other orders removes only the lines of this order and recalculates',
      async (status) => {
        orderRequests(request(status));
        queueSelects([{ id: 'other-order-line-id' }]);

        await release();

        expect(tx.delete).toHaveBeenCalledWith(paymentRequestItems);
        expect(
          new PgDialect().sqlToQuery(argOf(deleteWhere) as never).params,
        ).toEqual([paymentRequestId, purchaseOrderId]);
        expect(refreshTotals).toHaveBeenCalledWith(tx, paymentRequestId);
        expect(tx.update).not.toHaveBeenCalled();
        expect(argOf(insertedValues)).toEqual({
          paymentRequestId,
          action: PaymentRequestLogAction.ITEMS_CHANGED,
          content: 'Đơn mua bị hủy',
          performedBy: userId,
        });
      },
    );
  });
});
