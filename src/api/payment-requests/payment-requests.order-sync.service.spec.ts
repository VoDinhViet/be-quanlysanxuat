import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import postgres from 'postgres';
import { vi, type Mock } from 'vitest';

import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  Currency,
  PaymentRequestLogAction,
  paymentRequestLogs,
  PaymentRequestStatus,
  paymentRequests,
  PaymentTerm,
  PurchaseOrderStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import {
  getBilledQuotationQuantityByPurchaseOrderItemId,
  getReceivedQuantityByPurchaseOrderItemId,
} from '../purchase-orders/purchase-orders.query.js';
import { PaymentRequestsService } from './payment-requests.service.js';

vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));
vi.mock('../purchase-orders/purchase-orders.query.js', async () => ({
  ...(await vi.importActual<object>(
    '../purchase-orders/purchase-orders.query.js',
  )),
  orderAggregateSubquery: vi.fn(() => ({
    purchaseOrderId: 'ordered.purchaseOrderId',
    orderedQuantity: 'ordered.orderedQuantity',
  })),
  orderReceivedQuantitySubquery: vi.fn(() => ({
    purchaseOrderId: 'received.purchaseOrderId',
    receivedQuantity: 'received.receivedQuantity',
  })),
  getBilledQuotationQuantityByPurchaseOrderItemId: vi.fn(),
  getReceivedQuantityByPurchaseOrderItemId: vi.fn(),
}));

const paymentRequestId = 'payment-request-id';
const purchaseOrderId = 'purchase-order-id';
const userId = 'user-id';
const orderDate = new Date('2026-11-30T00:00:00Z');
const dayInMilliseconds = 24 * 60 * 60 * 1000;

describe('PaymentRequestsService sync with the purchase order', () => {
  let service: PaymentRequestsService;
  let tx: {
    select: Mock;
    update: Mock;
    insert: Mock;
  };
  let mockDb: { transaction: Mock };
  let setValues: Mock;
  let returning: Mock;
  let insertedPaymentRequest: Mock;
  let insertedLog: Mock;
  const generateCode = vi.mocked(generateDocumentCode);
  const received = vi.mocked(getReceivedQuantityByPurchaseOrderItemId);
  const billed = vi.mocked(getBilledQuotationQuantityByPurchaseOrderItemId);

  const queueSelects = (...selectResults: unknown[]) => {
    for (const selectResult of selectResults) {
      tx.select.mockReturnValueOnce(chainable(selectResult));
    }
  };
  const eligibleOrder = (overrides: Record<string, unknown> = {}) => ({
    code: 'DMH-00001',
    status: PurchaseOrderStatus.ORDERED,
    orderDate,
    paymentTerm: PaymentTerm.NET_30,
    advancePaymentAmount: 0,
    orderedQuantity: 10,
    receivedQuantity: 10,
    currency: Currency.VND,
    otherCost: 5000,
    ...overrides,
  });
  const orderLines = [
    {
      id: 'line-1',
      quantity: 10,
      unitPrice: 1000,
      quotationUnit: null,
      vatPercent: 10,
    },
  ];
  const existingRequest = (status: PaymentRequestStatus) => [
    { id: paymentRequestId, status },
  ];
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
  const uniqueViolation = () => {
    const violation = new postgres.PostgresError({
      code: '23505',
      message: 'duplicate key',
    } as never);
    return Object.assign(new Error('insert failed'), { cause: violation });
  };

  beforeEach(async () => {
    returning = vi.fn(() => Promise.resolve([{ id: paymentRequestId }]));
    setValues = vi.fn(() => ({ where: () => ({ returning }) }));
    insertedPaymentRequest = vi.fn(() => Promise.resolve(undefined));
    insertedLog = vi.fn(() => Promise.resolve(undefined));
    tx = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
      insert: vi.fn((table: unknown) => ({
        values: (values: unknown) => {
          if (table !== paymentRequests) {
            insertedLog(values);
            return Promise.resolve(undefined);
          }
          insertedPaymentRequest(values);
          return {
            returning: () =>
              Promise.resolve([{ id: 'new-payment-request-id' }]),
          };
        },
      })),
    };
    mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    generateCode.mockResolvedValue('YCTT-00099');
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

  describe('createIfOrderCompleted', () => {
    const run = () =>
      service.createIfOrderCompleted(tx as never, purchaseOrderId);

    it.each([
      PaymentRequestStatus.DRAFT,
      PaymentRequestStatus.PENDING,
      PaymentRequestStatus.REJECTED,
      PaymentRequestStatus.PAID,
    ])('keeps an existing %s request as it is', async (status) => {
      queueSelects(existingRequest(status));

      await run();

      expect(tx.select).toHaveBeenCalledTimes(1);
      noWrites();
    });

    it.each([
      ['the order is missing', undefined],
      ['the order is not ORDERED', { status: PurchaseOrderStatus.CANCELLED }],
      ['the order has no payment term', { paymentTerm: null }],
      ['the order has no quantity', { orderedQuantity: 0 }],
      ['the order is only partly received', { receivedQuantity: 9 }],
    ])('creates nothing when %s', async (_reason, overrides) => {
      queueSelects(
        [],
        overrides === undefined ? [] : [eligibleOrder(overrides)],
      );

      await run();

      expect(generateCode).not.toHaveBeenCalled();
      noWrites();
    });

    it('inserts a request from the settled amounts and logs it without a performer', async () => {
      queueSelects(
        [],
        [eligibleOrder({ advancePaymentAmount: 6000 })],
        orderLines,
      );

      await run();

      expect(generateCode).toHaveBeenCalledWith(
        tx,
        DocumentType.PAYMENT_REQUEST,
      );
      // 10 x 1000 + 10% VAT + 5000 = 16000, trừ tạm ứng 6000.
      expect(argOf(insertedPaymentRequest)).toMatchObject({
        code: 'YCTT-00099',
        purchaseOrderId,
        requestedAmount: 10000,
        advancePaymentAmount: 6000,
      });
      expect(tx.insert).toHaveBeenCalledWith(paymentRequestLogs);
      expect(argOf(insertedLog)).toEqual({
        paymentRequestId: 'new-payment-request-id',
        action: PaymentRequestLogAction.CREATED,
        content:
          'Tự động sinh yêu cầu thanh toán khi PO DMH-00001 nhận đủ hàng',
        performedBy: null,
      });
    });

    it.each([
      [PaymentTerm.IMMEDIATE, 0],
      [PaymentTerm.NET_15, 15],
      [PaymentTerm.NET_30, 30],
      [PaymentTerm.NET_60, 60],
      [PaymentTerm.NET_90, 90],
    ])(
      'sets the due date for %s at %i days after the order date',
      async (paymentTerm, days) => {
        queueSelects([], [eligibleOrder({ paymentTerm })], orderLines);

        await run();

        const { dueDate } = argOf(insertedPaymentRequest) as { dueDate: Date };
        expect(dueDate.getTime() - orderDate.getTime()).toBe(
          days * dayInMilliseconds,
        );
      },
    );

    it('bills a quotation-unit line by the billed quotation quantity', async () => {
      queueSelects(
        [],
        [eligibleOrder({ otherCost: 0 })],
        [
          {
            id: 'line-1',
            quantity: 10,
            unitPrice: 40000,
            quotationUnit: 'kg',
            vatPercent: 0,
          },
        ],
      );
      billed.mockResolvedValue(new Map([['line-1', 2]]));

      await run();

      expect(argOf(insertedPaymentRequest)).toMatchObject({
        requestedAmount: 80000,
      });
    });

    it('lets the unique index settle a race: a duplicate code is swallowed with no log', async () => {
      queueSelects([], [eligibleOrder()], orderLines);
      tx.insert.mockReturnValueOnce({
        values: () => ({ returning: () => Promise.reject(uniqueViolation()) }),
      });

      await expect(run()).resolves.toBeUndefined();

      expect(insertedLog).not.toHaveBeenCalled();
    });

    it('rethrows any other insert failure', async () => {
      queueSelects([], [eligibleOrder()], orderLines);
      tx.insert.mockReturnValueOnce({
        values: () => ({
          returning: () => Promise.reject(new Error('connection lost')),
        }),
      });

      await expect(run()).rejects.toThrow('connection lost');
    });

    it('revives a cancelled request as a clean draft instead of inserting', async () => {
      queueSelects(
        existingRequest(PaymentRequestStatus.CANCELLED),
        [eligibleOrder()],
        orderLines,
      );

      await run();

      expect(generateCode).not.toHaveBeenCalled();
      expect(tx.update).toHaveBeenCalledWith(paymentRequests);
      expect(argOf(setValues)).toEqual({
        requestedAmount: 16000,
        advancePaymentAmount: 0,
        dueDate: expect.any(Date) as Date,
        status: PaymentRequestStatus.DRAFT,
        extraCost: 0,
        extraCostNote: null,
        sentBy: null,
        sentAt: null,
        rejectedBy: null,
        rejectedAt: null,
        rejectionReason: null,
        cancelledBy: null,
        cancelledAt: null,
        cancellationReason: null,
      });
      expect(argOf(insertedLog)).toEqual({
        paymentRequestId,
        action: PaymentRequestLogAction.CREATED,
        content:
          'Tự động sinh lại yêu cầu thanh toán khi PO DMH-00001 nhận đủ hàng',
        performedBy: null,
      });
    });

    it('leaves a cancelled request alone when the order is not eligible', async () => {
      queueSelects(existingRequest(PaymentRequestStatus.CANCELLED), [
        eligibleOrder({ receivedQuantity: 3 }),
      ]);

      await run();

      noWrites();
    });

    it('loses the revive race with 409 E158 and writes no log', async () => {
      queueSelects(
        existingRequest(PaymentRequestStatus.CANCELLED),
        [eligibleOrder()],
        orderLines,
      );
      returning.mockResolvedValueOnce([]);

      expect(await errorOf(run())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E158,
      });
      expect(insertedLog).not.toHaveBeenCalled();
    });
  });

  describe('recreatePaymentRequest', () => {
    const run = () => service.recreatePaymentRequest(paymentRequestId, userId);
    const lockedRequest = (status: PaymentRequestStatus) => [
      { status, purchaseOrderId },
    ];

    it('rejects an unknown request with 404 E157', async () => {
      queueSelects([]);

      expect(await errorOf(run())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E157,
      });
      noWrites();
    });

    it.each([
      PaymentRequestStatus.DRAFT,
      PaymentRequestStatus.PENDING,
      PaymentRequestStatus.REJECTED,
      PaymentRequestStatus.PAID,
    ])(
      'rejects a %s request with 409 E158 before reading the order',
      async (status) => {
        queueSelects(lockedRequest(status));

        expect(await errorOf(run())).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E158,
        });
        expect(tx.select).toHaveBeenCalledTimes(1);
        noWrites();
      },
    );

    it.each([
      [
        'the order is no longer ORDERED',
        { status: PurchaseOrderStatus.CANCELLED },
      ],
      ['the order has no payment term', { paymentTerm: null }],
      ['the order is not fully received any more', { receivedQuantity: 5 }],
    ])('rejects with 409 E329 when %s', async (_reason, overrides) => {
      queueSelects(lockedRequest(PaymentRequestStatus.CANCELLED), [
        eligibleOrder(overrides),
      ]);

      expect(await errorOf(run())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E329,
      });
      noWrites();
    });

    it('rejects with 409 E329 when the order is gone', async () => {
      queueSelects(lockedRequest(PaymentRequestStatus.CANCELLED), []);

      expect(await errorOf(run())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E329,
      });
    });

    it('brings the request back to a draft with fresh figures and logs who did it', async () => {
      queueSelects(
        lockedRequest(PaymentRequestStatus.CANCELLED),
        [eligibleOrder({ advancePaymentAmount: 1000 })],
        orderLines,
      );

      await run();

      expect(argOf(setValues)).toMatchObject({
        status: PaymentRequestStatus.DRAFT,
        requestedAmount: 15000,
        advancePaymentAmount: 1000,
        extraCost: 0,
        extraCostNote: null,
        cancelledBy: null,
        cancellationReason: null,
      });
      expect(argOf(insertedLog)).toEqual({
        paymentRequestId,
        action: PaymentRequestLogAction.CREATED,
        content: 'Tạo lại yêu cầu thanh toán cho PO DMH-00001',
        performedBy: userId,
      });
      expect(generateCode).not.toHaveBeenCalled();
    });

    it('loses a race with 409 E158 and writes no log', async () => {
      queueSelects(
        lockedRequest(PaymentRequestStatus.CANCELLED),
        [eligibleOrder()],
        orderLines,
      );
      returning.mockResolvedValueOnce([]);

      expect(await errorOf(run())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E158,
      });
      expect(insertedLog).not.toHaveBeenCalled();
    });
  });
});
