import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { type SQL, sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  Currency,
  purchaseOrderItems,
  purchaseOrders,
  PurchaseOrderStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { PaymentRequestItemsService } from '../payment-requests/payment-request-items.service.js';
import { PaymentRequestsService } from '../payment-requests/payment-requests.service.js';
import { getReceivedQuantityByPurchaseOrderItemId } from './purchase-order-received-quantity.query.js';
import { getBilledQuotationQuantityByPurchaseOrderItemId } from './purchase-orders.query.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';

vi.mock('../inventory-receipts/inventory-receipts.query.js', async () => ({
  ...(await vi.importActual<object>(
    '../inventory-receipts/inventory-receipts.query.js',
  )),
  receiptIdsOfPurchaseOrder: vi.fn(
    async () =>
      (await vi.importActual<{ sql: typeof sql }>('drizzle-orm')).sql`select 1`,
  ),
}));
vi.mock('./purchase-order-received-quantity.query.js', async () => ({
  ...(await vi.importActual<object>(
    './purchase-order-received-quantity.query.js',
  )),
  getReceivedQuantityByPurchaseOrderItemId: vi.fn(),
}));
vi.mock('./purchase-orders.query.js', async () => ({
  ...(await vi.importActual<object>('./purchase-orders.query.js')),
  getBilledQuotationQuantityByPurchaseOrderItemId: vi.fn(),
}));

const purchaseOrderId = 'purchase-order-id';
const userId = 'user-id';

describe('PurchaseOrdersService close early and advance payment', () => {
  let service: PurchaseOrdersService;
  let tx: {
    select: Mock;
    update: Mock;
    delete: Mock;
    query: Record<string, Record<string, Mock>>;
  };
  let setValues: Mock;
  let findPurchaseOrder: Mock;
  let refreshOrderAdvance: Mock;
  const receivedByLine = vi.mocked(getReceivedQuantityByPurchaseOrderItemId);
  const billedByLine = vi.mocked(
    getBilledQuotationQuantityByPurchaseOrderItemId,
  );

  const queueTxSelects = (...selectResults: unknown[]) => {
    for (const selectResult of selectResults) {
      tx.select.mockReturnValueOnce(chainable(selectResult));
    }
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
  const updatesOf = (table: unknown) =>
    (tx.update.mock.calls as unknown[][]).flatMap((call, position) =>
      call[0] === table
        ? [(setValues.mock.calls[position] as unknown[])[0]]
        : [],
    );

  beforeEach(async () => {
    setValues = chainableMock(undefined);
    findPurchaseOrder = vi.fn();
    tx = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
      delete: vi.fn((): unknown => chainable(undefined)),
      query: { purchaseOrders: { findFirst: findPurchaseOrder } },
    };
    refreshOrderAdvance = vi.fn().mockResolvedValue(undefined);
    receivedByLine.mockResolvedValue(new Map());
    billedByLine.mockResolvedValue(new Map());
    const mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseOrdersService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PaymentRequestsService, useValue: {} },
        {
          provide: PaymentRequestItemsService,
          useValue: { refreshOrderAdvance },
        },
      ],
    }).compile();
    service = moduleRef.get(PurchaseOrdersService);
  });

  describe('closePurchaseOrder', () => {
    const openOrder = [{ status: PurchaseOrderStatus.ORDERED, closedAt: null }];
    const line = (id: string, quantity: number) => ({ id, quantity });

    const stubClose = (
      lines: { id: string; quantity: number }[],
      received: [string, number][],
      unpostedReceipts: unknown[] = [],
      order: unknown[] = openOrder,
    ) => {
      queueTxSelects(order, unpostedReceipts, lines);
      receivedByLine.mockResolvedValue(new Map(received));
    };
    const close = () =>
      service.closePurchaseOrder(
        purchaseOrderId,
        { reason: 'NCC không giao thêm' },
        userId,
      );

    it('rejects an unknown purchase order with 404 E121', async () => {
      queueTxSelects([]);

      expect(await errorOf(close())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E121,
      });
    });

    it.each([
      ['a pending order', PurchaseOrderStatus.PENDING_CONFIRMATION, null],
      ['a cancelled order', PurchaseOrderStatus.CANCELLED, null],
      [
        'an order already closed',
        PurchaseOrderStatus.ORDERED,
        new Date('2026-12-01T00:00:00Z'),
      ],
    ])('rejects closing %s with 409 E122', async (_label, status, closedAt) => {
      queueTxSelects([{ status, closedAt }]);

      expect(await errorOf(close())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E122,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rejects an order that still has an unposted receipt with 409 E285', async () => {
      stubClose(
        [line('a', 10)],
        [['a', 4]],
        [{ id: 'receipt-id', code: 'PNK-1' }],
      );

      expect(await errorOf(close())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E285,
      });
      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.delete).not.toHaveBeenCalled();
    });

    it('rejects an order that received nothing with 400 E286', async () => {
      stubClose([line('a', 10)], []);

      expect(await errorOf(close())).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E286,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rejects an order that received everything with 400 E286', async () => {
      stubClose(
        [line('a', 10), line('b', 5)],
        [
          ['a', 10],
          ['b', 5],
        ],
      );

      expect(await errorOf(close())).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E286,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('lowers a partly received line to what was received and notes why', async () => {
      stubClose([line('a', 10)], [['a', 4]]);

      await close();

      const [lineUpdate] = updatesOf(purchaseOrderItems) as [
        Record<string, unknown>,
      ];
      expect(
        new PgDialect().sqlToQuery(lineUpdate.originalQuantity as SQL).sql,
      ).toBe(
        'coalesce("purchase_order_items"."original_quantity", "purchase_order_items"."quantity")',
      );
      expect(lineUpdate).toEqual({
        quantity: 4,
        originalQuantity: expect.anything() as unknown,
        quantityAdjustmentReason:
          'Đóng sớm: đặt 10, nhận 4. NCC không giao thêm',
      });
    });

    it('lowers the quotation quantity of a line to the billed quantity', async () => {
      stubClose([line('a', 10)], [['a', 4]]);
      billedByLine.mockResolvedValue(new Map([['a', 1.6]]));

      await close();

      expect(updatesOf(purchaseOrderItems)).toEqual([
        expect.objectContaining({ quantity: 4, quotationQuantity: 1.6 }),
      ]);
    });

    it('cuts the adjustment note to the 500 characters of the column', async () => {
      stubClose([line('a', 10)], [['a', 4]]);

      await service.closePurchaseOrder(
        purchaseOrderId,
        { reason: 'x'.repeat(1000) },
        userId,
      );

      const [lineUpdate] = updatesOf(purchaseOrderItems) as [
        { quantityAdjustmentReason: string },
      ];
      expect(lineUpdate.quantityAdjustmentReason).toHaveLength(500);
    });

    it('deletes the lines that received nothing and keeps the full lines', async () => {
      stubClose(
        [line('a', 10), line('b', 6), line('c', 3)],
        [
          ['a', 10],
          ['b', 2],
        ],
      );

      await close();

      expect(tx.delete).toHaveBeenCalledTimes(1);
      expect(tx.delete).toHaveBeenCalledWith(purchaseOrderItems);
      expect(updatesOf(purchaseOrderItems)).toEqual([
        expect.objectContaining({ quantity: 2 }),
      ]);
    });

    it('does not delete when every line received something', async () => {
      stubClose(
        [line('a', 10), line('b', 6)],
        [
          ['a', 3],
          ['b', 6],
        ],
      );

      await close();

      expect(tx.delete).not.toHaveBeenCalled();
    });

    it('stamps the order closed without changing its status', async () => {
      stubClose([line('a', 10)], [['a', 4]]);

      await close();

      expect(updatesOf(purchaseOrders)).toEqual([
        {
          closedBy: userId,
          closedAt: expect.any(Date) as Date,
          closureReason: 'NCC không giao thêm',
        },
      ]);
    });
  });

  describe('updatePurchaseOrderAdvancePayment', () => {
    const advanceOrder = (overrides: Record<string, unknown> = {}) => ({
      status: PurchaseOrderStatus.ORDERED,
      currency: Currency.VND,
      otherCost: 500,
      items: [
        {
          quantity: 10,
          unitPrice: 1000,
          quotationQuantity: null,
          vatPercent: 10,
        },
      ],
      ...overrides,
    });
    const advance = (
      advancePaymentAmount: number,
      advancePaymentNote?: string | null,
    ) =>
      service.updatePurchaseOrderAdvancePayment(
        purchaseOrderId,
        { advancePaymentAmount, advancePaymentNote },
        userId,
      );

    beforeEach(() => {
      findPurchaseOrder.mockResolvedValue(advanceOrder());
    });

    it('rejects an unknown purchase order with 404 E121', async () => {
      findPurchaseOrder.mockResolvedValue(undefined);

      expect(await errorOf(advance(1000))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E121,
      });
    });

    it('rejects a cancelled order with 409 E313 and writes nothing', async () => {
      findPurchaseOrder.mockResolvedValue(
        advanceOrder({ status: PurchaseOrderStatus.CANCELLED }),
      );

      expect(await errorOf(advance(1000))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E313,
      });
      expect(refreshOrderAdvance).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rejects an advance above the estimated total with 422 E312', async () => {
      expect(await errorOf(advance(11501))).toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E312,
      });
      expect(refreshOrderAdvance).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('accepts an advance equal to the estimated total', async () => {
      await advance(11500);

      expect(updatesOf(purchaseOrders)).toEqual([
        { advancePaymentAmount: 11500, advancePaymentNote: null },
      ]);
    });

    it('refreshes the payment requests after the order holds the new advance', async () => {
      await advance(3000);

      expect(refreshOrderAdvance).toHaveBeenCalledWith(
        tx,
        purchaseOrderId,
        userId,
      );
      expect(setValues.mock.invocationCallOrder[0]).toBeLessThan(
        refreshOrderAdvance.mock.invocationCallOrder[0],
      );
    });

    it.each([ErrorCode.E284, ErrorCode.E317])(
      'fails the whole transaction when the payment request refuses with %s',
      async (errorCode) => {
        refreshOrderAdvance.mockRejectedValue(
          new AppException(errorCode, HttpStatus.CONFLICT),
        );

        expect(await errorOf(advance(1000))).toMatchObject({ errorCode });
      },
    );

    it('stores the advance and its note, and clears a missing note to null', async () => {
      await advance(2000, 'Chuyển khoản đợt 1');
      await advance(0);

      expect(updatesOf(purchaseOrders)).toEqual([
        {
          advancePaymentAmount: 2000,
          advancePaymentNote: 'Chuyển khoản đợt 1',
        },
        { advancePaymentAmount: 0, advancePaymentNote: null },
      ]);
    });

    it('prices a line by its quotation quantity when estimating the total', async () => {
      findPurchaseOrder.mockResolvedValue(
        advanceOrder({
          otherCost: 0,
          items: [
            {
              quantity: 10,
              unitPrice: 1000,
              quotationQuantity: 2,
              vatPercent: 0,
            },
          ],
        }),
      );

      expect(await errorOf(advance(2001))).toMatchObject({
        errorCode: ErrorCode.E312,
      });
      await expect(advance(2000)).resolves.toBeUndefined();
    });
  });
});
