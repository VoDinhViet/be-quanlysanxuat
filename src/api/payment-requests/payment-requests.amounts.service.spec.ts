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
  paymentRequestLogs,
  PaymentRequestStatus,
  paymentRequests,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import {
  getBilledQuotationQuantityByPurchaseOrderItemId,
  getReceivedQuantityByPurchaseOrderItemId,
} from '../purchase-orders/purchase-orders.query.js';
import { PaymentRequestsService } from './payment-requests.service.js';

vi.mock('../purchase-orders/purchase-orders.query.js', async () => ({
  ...(await vi.importActual<object>(
    '../purchase-orders/purchase-orders.query.js',
  )),
  getBilledQuotationQuantityByPurchaseOrderItemId: vi.fn(),
  getReceivedQuantityByPurchaseOrderItemId: vi.fn(),
}));

const paymentRequestId = 'payment-request-id';
const purchaseOrderId = 'purchase-order-id';
const userId = 'user-id';

describe('PaymentRequestsService amounts', () => {
  let service: PaymentRequestsService;
  let tx: {
    select: Mock;
    update: Mock;
    insert: Mock;
    query: { paymentRequests: { findFirst: Mock } };
  };
  let setValues: Mock;
  let whereCondition: Mock;
  let returning: Mock;
  let insertedValues: Mock;
  const received = vi.mocked(getReceivedQuantityByPurchaseOrderItemId);
  const billed = vi.mocked(getBilledQuotationQuantityByPurchaseOrderItemId);

  const purchaseOrderOf = (overrides: Record<string, unknown> = {}) => ({
    currency: Currency.VND,
    otherCost: 5000,
    items: [
      {
        id: 'line-1',
        quantity: 10,
        unitPrice: 1000,
        quotationUnit: null,
        vatPercent: 10,
      },
    ],
    ...overrides,
  });
  const lockedPaymentRequest = (overrides: Record<string, unknown> = {}) => ({
    status: PaymentRequestStatus.DRAFT,
    advancePaymentAmount: 0,
    purchaseOrder: purchaseOrderOf(),
    ...overrides,
  });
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
  const lockRow = (row: unknown) =>
    tx.select.mockReturnValueOnce(chainable(row));

  beforeEach(async () => {
    returning = vi.fn(() => Promise.resolve([{ id: paymentRequestId }]));
    whereCondition = vi.fn(() => ({ returning }));
    setValues = vi.fn(() => ({ where: whereCondition }));
    insertedValues = vi.fn(() => Promise.resolve(undefined));
    tx = {
      select: chainableMock([{ id: paymentRequestId }]),
      update: vi.fn(() => ({ set: setValues })),
      insert: vi.fn(() => ({ values: insertedValues })),
      query: { paymentRequests: { findFirst: vi.fn() } },
    };
    const mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    received.mockResolvedValue(new Map([['line-1', 10]]));
    billed.mockResolvedValue(new Map());

    const moduleRef = await Test.createTestingModule({
      providers: [
        PaymentRequestsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles: vi.fn() } },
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

    it('rejects an unknown request with 404 E157 and writes nothing', async () => {
      tx.query.paymentRequests.findFirst.mockResolvedValue(undefined);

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
        tx.query.paymentRequests.findFirst.mockResolvedValue(
          lockedPaymentRequest({ status }),
        );

        expect(await errorOf(update(100))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E158,
        });
        expect(received).not.toHaveBeenCalled();
        noWrites();
      },
    );

    it('locks the row before reading the advance it depends on', async () => {
      tx.query.paymentRequests.findFirst.mockResolvedValue(
        lockedPaymentRequest(),
      );

      await update(100);

      expect(tx.select.mock.invocationCallOrder[0]).toBeLessThan(
        tx.query.paymentRequests.findFirst.mock.invocationCallOrder[0],
      );
    });

    it.each([PaymentRequestStatus.DRAFT, PaymentRequestStatus.REJECTED])(
      'on a %s request adds the extra cost to what is left after the advance',
      async (status) => {
        // 10 x 1000 + 10% VAT + 5000 chi phí khác = 16000, trừ tạm ứng 6000 còn 10000.
        tx.query.paymentRequests.findFirst.mockResolvedValue(
          lockedPaymentRequest({ status, advancePaymentAmount: 6000 }),
        );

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
      tx.query.paymentRequests.findFirst.mockResolvedValue(
        lockedPaymentRequest(),
      );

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
      tx.query.paymentRequests.findFirst.mockResolvedValue(
        lockedPaymentRequest(),
      );

      await update(-1000);

      expect(argOf(setValues)).toMatchObject({
        extraCost: -1000,
        requestedAmount: 15000,
      });
    });

    it('rounds the requested amount to cents', async () => {
      tx.query.paymentRequests.findFirst.mockResolvedValue(
        lockedPaymentRequest(),
      );

      await update(0.126);

      expect(argOf(setValues)).toMatchObject({ requestedAmount: 16000.13 });
    });

    it('refuses a deduction that would push the amount below zero with 422 E328', async () => {
      tx.query.paymentRequests.findFirst.mockResolvedValue(
        lockedPaymentRequest(),
      );

      expect(await errorOf(update(-16001))).toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E328,
      });
      noWrites();
    });

    it('accepts a deduction that brings the amount to exactly zero', async () => {
      tx.query.paymentRequests.findFirst.mockResolvedValue(
        lockedPaymentRequest(),
      );

      await update(-16000);

      expect(argOf(setValues)).toMatchObject({ requestedAmount: 0 });
    });

    it('bills quotation-unit lines by the billed quotation quantity, not the received one', async () => {
      tx.query.paymentRequests.findFirst.mockResolvedValue(
        lockedPaymentRequest({
          purchaseOrder: purchaseOrderOf({
            otherCost: 0,
            items: [
              {
                id: 'line-1',
                quantity: 10,
                unitPrice: 40000,
                quotationUnit: 'kg',
                vatPercent: 0,
              },
            ],
          }),
        }),
      );
      billed.mockResolvedValue(new Map([['line-1', 2]]));

      await update(0);

      expect(argOf(setValues)).toMatchObject({ requestedAmount: 80000 });
    });

    it('counts an advance above the total as nothing due', async () => {
      tx.query.paymentRequests.findFirst.mockResolvedValue(
        lockedPaymentRequest({ advancePaymentAmount: 20000 }),
      );

      await update(300);

      expect(argOf(setValues)).toMatchObject({ requestedAmount: 300 });
    });

    it('loses a race against send with 409 E158 and writes no log', async () => {
      tx.query.paymentRequests.findFirst.mockResolvedValue(
        lockedPaymentRequest(),
      );
      returning.mockResolvedValueOnce([]);

      expect(await errorOf(update(100))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E158,
      });
      expect(tx.insert).not.toHaveBeenCalled();
    });
  });

  describe('applyAdvancePayment', () => {
    const apply = (balanceDue = 10000, advancePaymentAmount = 6000) =>
      service.applyAdvancePayment(tx as never, {
        purchaseOrderId,
        advancePaymentAmount,
        balanceDue,
        currency: Currency.VND,
        userId,
      });
    const existing = (status: PaymentRequestStatus, extraCost = 0) =>
      lockRow([{ id: paymentRequestId, status, extraCost }]);

    it('does nothing when the order has no payment request yet', async () => {
      lockRow([]);

      await apply();

      noWrites();
    });

    it('does nothing for a cancelled request, which is regenerated from the order later', async () => {
      existing(PaymentRequestStatus.CANCELLED);

      await apply();

      noWrites();
    });

    it('refuses a paid request with 409 E284', async () => {
      existing(PaymentRequestStatus.PAID);

      expect(await errorOf(apply())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E284,
      });
      noWrites();
    });

    it('refuses a request the accountant is reviewing with 409 E317', async () => {
      existing(PaymentRequestStatus.PENDING);

      expect(await errorOf(apply())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E317,
      });
      noWrites();
    });

    it.each([PaymentRequestStatus.DRAFT, PaymentRequestStatus.REJECTED])(
      'writes the advance and the balance on a %s request and logs it',
      async (status) => {
        existing(status);

        await apply(10000, 6000);
        expect(argOf(setValues)).toEqual({
          advancePaymentAmount: 6000,
          requestedAmount: 10000,
        });
        expect(
          new PgDialect().sqlToQuery(argOf(whereCondition) as never).params,
        ).toEqual([paymentRequestId, 'DRAFT', 'REJECTED']);
        expect(argOf(insertedValues)).toEqual({
          paymentRequestId,
          action: PaymentRequestLogAction.ADVANCE_PAYMENT_UPDATED,
          content: `Cập nhật tiền tạm ứng ${formatDecimal(6000)} đ, còn lại phải thanh toán ${formatDecimal(10000)} đ`,
          performedBy: userId,
        });
      },
    );

    it('keeps the extra cost on top of the balance and says so in the log', async () => {
      existing(PaymentRequestStatus.DRAFT, 500);

      await apply(10000, 6000);

      expect(argOf(setValues)).toMatchObject({ requestedAmount: 10500 });
      expect((argOf(insertedValues) as { content: string }).content).toContain(
        `đã gồm chi phí phát sinh ${formatDecimal(500)} đ`,
      );
    });

    it('refuses a deduction deeper than the balance with 422 E328', async () => {
      existing(PaymentRequestStatus.DRAFT, -10001);

      expect(await errorOf(apply(10000, 6000))).toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E328,
      });
      noWrites();
    });

    it('loses a race with 409 E158 and writes no log', async () => {
      existing(PaymentRequestStatus.DRAFT);
      returning.mockResolvedValueOnce([]);

      expect(await errorOf(apply())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E158,
      });
      expect(tx.insert).not.toHaveBeenCalled();
    });
  });

  describe('getSettledTotalAmount', () => {
    it('returns null while the order has no payment request', async () => {
      lockRow([]);

      expect(
        await service.getSettledTotalAmount(tx as never, purchaseOrderId),
      ).toBeNull();
    });

    it('returns null for a cancelled request', async () => {
      lockRow([
        {
          status: PaymentRequestStatus.CANCELLED,
          requestedAmount: 10000,
          advancePaymentAmount: 0,
          extraCost: 0,
        },
      ]);

      expect(
        await service.getSettledTotalAmount(tx as never, purchaseOrderId),
      ).toBeNull();
    });

    it('returns the goods total: requested plus advance minus extra cost', async () => {
      lockRow([
        {
          status: PaymentRequestStatus.DRAFT,
          requestedAmount: 12500,
          advancePaymentAmount: 6000,
          extraCost: 2500,
        },
      ]);

      expect(
        await service.getSettledTotalAmount(tx as never, purchaseOrderId),
      ).toBe(16000);
    });
  });

  describe('cancelForOrder', () => {
    const cancelFor = (reason = 'Đơn mua bị hủy') =>
      service.cancelForOrder(tx as never, purchaseOrderId, userId, reason);
    const existing = (status: PaymentRequestStatus) =>
      tx.query.paymentRequests.findFirst.mockResolvedValue({
        id: paymentRequestId,
        status,
      });

    it('does nothing when the order has no payment request', async () => {
      tx.query.paymentRequests.findFirst.mockResolvedValue(undefined);

      await cancelFor();

      noWrites();
    });

    it('does nothing when the request is already cancelled', async () => {
      existing(PaymentRequestStatus.CANCELLED);

      await cancelFor();

      noWrites();
    });

    it('refuses a paid request with 409 E284', async () => {
      existing(PaymentRequestStatus.PAID);

      expect(await errorOf(cancelFor())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E284,
      });
      noWrites();
    });

    it.each([
      PaymentRequestStatus.DRAFT,
      PaymentRequestStatus.PENDING,
      PaymentRequestStatus.REJECTED,
    ])(
      'cancels a %s request with the reason given by the caller',
      async (status) => {
        existing(status);

        await cancelFor('Phiếu nhập bị hủy');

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
      },
    );
  });
});
