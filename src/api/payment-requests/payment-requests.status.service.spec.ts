import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { PgDialect } from 'drizzle-orm/pg-core';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  PaymentRequestLogAction,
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
const userId = 'user-id';
const allStatuses = Object.values(PaymentRequestStatus);

describe('PaymentRequestsService status transitions', () => {
  let service: PaymentRequestsService;
  let mockDb: {
    select: Mock;
    update: Mock;
    transaction: Mock;
  };
  let tx: { update: Mock; insert: Mock };
  let setValues: Mock;
  let whereCondition: Mock;
  let returning: Mock;
  let insertedValues: Mock;
  let refreshOtherRequests: Mock;

  const currentStatus = (status: PaymentRequestStatus | null) => {
    mockDb.select.mockReturnValueOnce(chainable(status ? [{ status }] : []));
  };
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
  const paramsOfWhere = () =>
    new PgDialect().sqlToQuery(argOf(whereCondition) as never).params;
  const noWrites = () => {
    expect(mockDb.transaction).not.toHaveBeenCalled();
    expect(mockDb.update).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.insert).not.toHaveBeenCalled();
  };

  beforeEach(async () => {
    returning = vi.fn(() => Promise.resolve([{ id: paymentRequestId }]));
    whereCondition = vi.fn(() =>
      Object.assign(Promise.resolve(undefined), { returning }),
    );
    setValues = vi.fn(() => ({ where: whereCondition }));
    insertedValues = vi.fn(() => Promise.resolve(undefined));
    refreshOtherRequests = vi.fn(() => Promise.resolve());
    tx = {
      update: vi.fn(() => ({ set: setValues })),
      insert: vi.fn(() => ({ values: insertedValues })),
    };
    mockDb = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PaymentRequestsService,
        {
          provide: PaymentRequestItemsService,
          useValue: {
            lockRequestOrders: vi.fn().mockResolvedValue([]),
            refreshOtherRequests,
          },
        },
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(PaymentRequestsService);
  });

  describe.each([
    [
      'markPaymentRequestPaid',
      () => service.markPaymentRequestPaid(paymentRequestId, userId),
    ],
    [
      'sendPaymentRequest',
      () => service.sendPaymentRequest(paymentRequestId, userId),
    ],
    [
      'rejectPaymentRequest',
      () =>
        service.rejectPaymentRequest(
          paymentRequestId,
          { reason: 'Sai' },
          userId,
        ),
    ],
    [
      'cancelPaymentRequest',
      () =>
        service.cancelPaymentRequest(
          paymentRequestId,
          { reason: 'Hủy' },
          userId,
        ),
    ],
    [
      'updatePaymentRequestInvoice',
      () =>
        service.updatePaymentRequestInvoice(paymentRequestId, {
          supplierInvoiceNo: 'HD',
        }),
    ],
    [
      'updatePaymentRequestNote',
      () =>
        service.updatePaymentRequestNote(paymentRequestId, { note: 'Ghi chú' }),
    ],
    [
      'updatePaymentRequestUrgency',
      () =>
        service.updatePaymentRequestUrgency(paymentRequestId, {
          isUrgent: true,
        }),
    ],
  ])('%s', (_name, call) => {
    it('rejects an unknown request with 404 E157 and writes nothing', async () => {
      currentStatus(null);

      expect(await errorOf(call())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E157,
      });
      noWrites();
    });
  });

  describe('markPaymentRequestPaid', () => {
    it.each(
      allStatuses.filter((status) => status !== PaymentRequestStatus.PENDING),
    )(
      'rejects a %s request with 409 E158 before opening a transaction',
      async (status) => {
        currentStatus(status);

        expect(
          await errorOf(
            service.markPaymentRequestPaid(paymentRequestId, userId),
          ),
        ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E158 });
        noWrites();
      },
    );

    it('moves a PENDING request to PAID, recording who and when, and logs it', async () => {
      currentStatus(PaymentRequestStatus.PENDING);

      await service.markPaymentRequestPaid(paymentRequestId, userId);

      expect(tx.update).toHaveBeenCalledWith(paymentRequests);
      expect(argOf(setValues)).toEqual({
        status: PaymentRequestStatus.PAID,
        paidBy: userId,
        paidAt: expect.any(Date) as Date,
      });
      expect(paramsOfWhere()).toEqual([paymentRequestId, 'PENDING']);
      expect(tx.insert).toHaveBeenCalledWith(paymentRequestLogs);
      expect(argOf(insertedValues)).toEqual({
        paymentRequestId,
        action: PaymentRequestLogAction.PAID,
        content: 'Đánh dấu đã thanh toán',
        performedBy: userId,
      });
    });

    it('loses a race with 409 E158 and writes no log', async () => {
      currentStatus(PaymentRequestStatus.PENDING);
      returning.mockResolvedValueOnce([]);

      expect(
        await errorOf(service.markPaymentRequestPaid(paymentRequestId, userId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E158 });
      expect(tx.insert).not.toHaveBeenCalled();
    });
  });

  describe('sendPaymentRequest', () => {
    it.each([
      PaymentRequestStatus.PENDING,
      PaymentRequestStatus.PAID,
      PaymentRequestStatus.CANCELLED,
    ])('rejects a %s request with 409 E158', async (status) => {
      currentStatus(status);

      expect(
        await errorOf(service.sendPaymentRequest(paymentRequestId, userId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E158 });
      noWrites();
    });

    it.each([PaymentRequestStatus.DRAFT, PaymentRequestStatus.REJECTED])(
      'moves a %s request to PENDING, recording the sender, and logs it',
      async (status) => {
        currentStatus(status);

        await service.sendPaymentRequest(paymentRequestId, userId);

        expect(argOf(setValues)).toEqual({
          status: PaymentRequestStatus.PENDING,
          sentBy: userId,
          sentAt: expect.any(Date) as Date,
        });
        expect(paramsOfWhere()).toEqual([
          paymentRequestId,
          'DRAFT',
          'REJECTED',
        ]);
        expect(argOf(insertedValues)).toEqual({
          paymentRequestId,
          action: PaymentRequestLogAction.SENT,
          content: 'Đề nghị thanh toán',
          performedBy: userId,
        });
      },
    );

    it('loses a race with 409 E158 and writes no log', async () => {
      currentStatus(PaymentRequestStatus.DRAFT);
      returning.mockResolvedValueOnce([]);

      expect(
        await errorOf(service.sendPaymentRequest(paymentRequestId, userId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E158 });
      expect(tx.insert).not.toHaveBeenCalled();
    });
  });

  describe('rejectPaymentRequest', () => {
    it.each(
      allStatuses.filter((status) => status !== PaymentRequestStatus.PENDING),
    )('rejects a %s request with 409 E158', async (status) => {
      currentStatus(status);

      expect(
        await errorOf(
          service.rejectPaymentRequest(
            paymentRequestId,
            { reason: 'Sai' },
            userId,
          ),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E158 });
      noWrites();
    });

    it('keeps the reason and who rejected, and logs it', async () => {
      currentStatus(PaymentRequestStatus.PENDING);

      await service.rejectPaymentRequest(
        paymentRequestId,
        { reason: 'Thiếu hóa đơn' },
        userId,
      );

      expect(argOf(setValues)).toEqual({
        status: PaymentRequestStatus.REJECTED,
        rejectedBy: userId,
        rejectedAt: expect.any(Date) as Date,
        rejectionReason: 'Thiếu hóa đơn',
      });
      expect(paramsOfWhere()).toEqual([paymentRequestId, 'PENDING']);
      expect(argOf(insertedValues)).toEqual({
        paymentRequestId,
        action: PaymentRequestLogAction.REJECTED,
        content: 'Từ chối thanh toán — lý do: Thiếu hóa đơn',
        performedBy: userId,
      });
    });

    it('cuts the log to 1000 characters but keeps the whole reason', async () => {
      currentStatus(PaymentRequestStatus.PENDING);
      const reason = 'x'.repeat(1000);

      await service.rejectPaymentRequest(paymentRequestId, { reason }, userId);

      expect(
        (argOf(setValues) as { rejectionReason: string }).rejectionReason,
      ).toHaveLength(1000);
      expect(
        (argOf(insertedValues) as { content: string }).content,
      ).toHaveLength(1000);
    });

    it('loses a race with 409 E158 and writes no log', async () => {
      currentStatus(PaymentRequestStatus.PENDING);
      returning.mockResolvedValueOnce([]);

      expect(
        await errorOf(
          service.rejectPaymentRequest(
            paymentRequestId,
            { reason: 'Sai' },
            userId,
          ),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E158 });
      expect(tx.insert).not.toHaveBeenCalled();
    });
  });

  describe('cancelPaymentRequest', () => {
    it.each([PaymentRequestStatus.PAID, PaymentRequestStatus.CANCELLED])(
      'rejects a %s request with 409 E158',
      async (status) => {
        currentStatus(status);

        expect(
          await errorOf(
            service.cancelPaymentRequest(
              paymentRequestId,
              { reason: 'Hủy' },
              userId,
            ),
          ),
        ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E158 });
        noWrites();
      },
    );

    it.each([
      PaymentRequestStatus.DRAFT,
      PaymentRequestStatus.PENDING,
      PaymentRequestStatus.REJECTED,
    ])(
      'cancels a %s request, recording the reason, and logs it',
      async (status) => {
        currentStatus(status);

        await service.cancelPaymentRequest(
          paymentRequestId,
          { reason: 'Nhập nhầm' },
          userId,
        );

        expect(argOf(setValues)).toEqual({
          status: PaymentRequestStatus.CANCELLED,
          cancelledBy: userId,
          cancelledAt: expect.any(Date) as Date,
          cancellationReason: 'Nhập nhầm',
        });
        expect(paramsOfWhere()).toEqual([
          paymentRequestId,
          'DRAFT',
          'PENDING',
          'REJECTED',
        ]);
        expect(argOf(insertedValues)).toEqual({
          paymentRequestId,
          action: PaymentRequestLogAction.CANCELLED,
          content: 'Hủy yêu cầu — lý do: Nhập nhầm',
          performedBy: userId,
        });
      },
    );

    it('loses a race with 409 E158 and writes no log', async () => {
      currentStatus(PaymentRequestStatus.PENDING);
      returning.mockResolvedValueOnce([]);

      expect(
        await errorOf(
          service.cancelPaymentRequest(
            paymentRequestId,
            { reason: 'Hủy' },
            userId,
          ),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E158 });
      expect(tx.insert).not.toHaveBeenCalled();
    });
  });

  describe.each([
    ['updatePaymentRequestInvoice', 'supplierInvoiceNo'],
    ['updatePaymentRequestNote', 'note'],
  ] as const)('%s', (method, field) => {
    const update = (value: string | null | undefined) =>
      method === 'updatePaymentRequestInvoice'
        ? service.updatePaymentRequestInvoice(paymentRequestId, {
            supplierInvoiceNo: value,
          })
        : service.updatePaymentRequestNote(paymentRequestId, { note: value });

    it('rejects a cancelled request with 409 E158', async () => {
      currentStatus(PaymentRequestStatus.CANCELLED);

      expect(await errorOf(update('HD-1'))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E158,
      });
      noWrites();
    });

    it.each(
      allStatuses.filter((status) => status !== PaymentRequestStatus.CANCELLED),
    )(
      'writes the trimmed value on a %s request without a transaction or log',
      async (status) => {
        currentStatus(status);

        await update('  HD-1  ');

        expect(mockDb.update).toHaveBeenCalledWith(paymentRequests);
        expect(argOf(setValues)).toEqual({ [field]: 'HD-1' });
        expect(mockDb.transaction).not.toHaveBeenCalled();
        expect(tx.insert).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['whitespace', '   '],
      ['null', null],
      ['nothing', undefined],
    ])('clears the value when given %s', async (_name, value) => {
      currentStatus(PaymentRequestStatus.PAID);

      await update(value);

      expect(argOf(setValues)).toEqual({ [field]: null });
    });
  });

  describe('updatePaymentRequestUrgency', () => {
    it.each([PaymentRequestStatus.PAID, PaymentRequestStatus.CANCELLED])(
      'rejects a %s request with 409 E158',
      async (status) => {
        currentStatus(status);

        expect(
          await errorOf(
            service.updatePaymentRequestUrgency(paymentRequestId, {
              isUrgent: true,
            }),
          ),
        ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E158 });
        noWrites();
      },
    );

    it.each([
      PaymentRequestStatus.DRAFT,
      PaymentRequestStatus.PENDING,
      PaymentRequestStatus.REJECTED,
    ])('flags a %s request', async (status) => {
      currentStatus(status);

      await service.updatePaymentRequestUrgency(paymentRequestId, {
        isUrgent: false,
      });

      expect(argOf(setValues)).toEqual({ isUrgent: false });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });
  });
});
