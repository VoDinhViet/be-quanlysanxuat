import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  inventoryReceiptItems,
  inventoryReceipts,
  InventoryDocumentStatus,
  purchaseOrders,
  PurchaseOrderStatus,
  purchaseQuotationItemSuppliers,
  PurchaseQuotationStatus,
  purchaseQuotations,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { PaymentRequestItemsService } from '../payment-requests/payment-request-items.service.js';
import { PaymentRequestsService } from '../payment-requests/payment-requests.service.js';
import { lockPurchaseOrders } from './purchase-order-lock.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';

vi.mock('./purchase-order-lock.js', () => ({ lockPurchaseOrders: vi.fn() }));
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
  orderReceivedQuantitySubquery: () => ({
    purchaseOrderId: sql`purchase_order_id`,
    receivedQuantity: sql`received_quantity`,
  }),
}));

const purchaseOrderId = 'purchase-order-id';
const quotationId = 'quotation-id';
const userId = 'user-id';
const orderCode = 'DMH-2026-0001';

const cancellableOrder = (overrides: Record<string, unknown> = {}) => ({
  id: purchaseOrderId,
  code: orderCode,
  status: PurchaseOrderStatus.PENDING_CONFIRMATION,
  quotationId,
  quotation: { status: PurchaseQuotationStatus.APPROVED },
  ...overrides,
});

describe('PurchaseOrdersService cancel', () => {
  let service: PurchaseOrdersService;
  let findPurchaseOrder: Mock;
  let setValues: Mock;
  let mockDb: {
    query: Record<string, Record<string, Mock>>;
    select: Mock;
    transaction: Mock;
  };
  let tx: {
    select: Mock;
    update: Mock;
    delete: Mock;
  };
  let releaseOrder: Mock;
  const lockOrders = vi.mocked(lockPurchaseOrders);

  const queueTxSelects = (...selectResults: unknown[]) => {
    tx.select.mockReset();
    tx.select.mockReturnValue(chainable([]));
    for (const selectResult of [[{ quantity: 0 }], [], ...selectResults]) {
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
  const deletesOf = (table: unknown) =>
    (tx.delete.mock.calls as unknown[][]).filter((call) => call[0] === table);

  beforeEach(async () => {
    findPurchaseOrder = vi.fn().mockResolvedValue(cancellableOrder());
    setValues = chainableMock([{ id: purchaseOrderId }]);
    releaseOrder = vi.fn().mockResolvedValue(undefined);
    lockOrders.mockReset().mockResolvedValue([purchaseOrderId]);
    tx = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
      delete: vi.fn((): unknown => chainable(undefined)),
    };
    queueTxSelects([], [{ total: 0 }]);
    mockDb = {
      query: { purchaseOrders: { findFirst: findPurchaseOrder } },
      select: vi.fn(),
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseOrdersService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PaymentRequestsService, useValue: { releaseOrder } },
        { provide: PaymentRequestItemsService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(PurchaseOrdersService);
  });

  it('rejects an unknown purchase order with 404 E121 without opening a transaction', async () => {
    findPurchaseOrder.mockResolvedValue(undefined);

    expect(
      await errorOf(
        service.cancelPurchaseOrder(purchaseOrderId, { reason: 'x' }, userId),
      ),
    ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E121 });
    expect(mockDb.transaction).not.toHaveBeenCalled();
  });

  it('rejects cancelling an order twice with 409 E122', async () => {
    findPurchaseOrder.mockResolvedValue(
      cancellableOrder({ status: PurchaseOrderStatus.CANCELLED }),
    );

    expect(
      await errorOf(
        service.cancelPurchaseOrder(purchaseOrderId, { reason: 'x' }, userId),
      ),
    ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E122 });
    expect(mockDb.transaction).not.toHaveBeenCalled();
  });

  it('rejects an order that still holds received goods with 409 E124 and writes nothing', async () => {
    tx.select.mockReset();
    tx.select.mockReturnValueOnce(chainable([{ quantity: 1 }]));

    expect(
      await errorOf(
        service.cancelPurchaseOrder(purchaseOrderId, { reason: 'x' }, userId),
      ),
    ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E124 });
    expect(releaseOrder).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
  });

  it('rejects an order with a confirmed receipt that is not posted yet with 409 E285 and writes nothing', async () => {
    tx.select.mockReset();
    tx.select
      .mockReturnValueOnce(chainable([{ quantity: 0 }]))
      .mockReturnValueOnce(chainable([{ id: 'receipt-id', code: 'PNK-1' }]));

    expect(
      await errorOf(
        service.cancelPurchaseOrder(purchaseOrderId, { reason: 'x' }, userId),
      ),
    ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E285 });
    expect(lockOrders).toHaveBeenCalledWith(tx, [purchaseOrderId]);
    expect(releaseOrder).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.delete).not.toHaveBeenCalled();
  });

  it.each([
    PurchaseOrderStatus.PENDING_CONFIRMATION,
    PurchaseOrderStatus.ORDERED,
  ])(
    'cancels a %s order with the reason, the user and the time',
    async (status) => {
      findPurchaseOrder.mockResolvedValue(cancellableOrder({ status }));

      await service.cancelPurchaseOrder(
        purchaseOrderId,
        { reason: 'NCC hết hàng' },
        userId,
      );

      expect(updatesOf(purchaseOrders)).toEqual([
        {
          status: PurchaseOrderStatus.CANCELLED,
          cancelledBy: userId,
          cancelledAt: expect.any(Date) as Date,
          cancellationReason: 'NCC hết hàng',
        },
      ]);
    },
  );

  it('releases the order from its payment requests inside the same transaction', async () => {
    await service.cancelPurchaseOrder(purchaseOrderId, { reason: 'x' }, userId);

    expect(releaseOrder).toHaveBeenCalledWith(
      tx,
      purchaseOrderId,
      userId,
      `PO ${orderCode} bị huỷ`,
    );
  });

  it('locks the order before its payment requests and receipts', async () => {
    await service.cancelPurchaseOrder(purchaseOrderId, { reason: 'x' }, userId);

    expect(lockOrders).toHaveBeenCalledWith(tx, [purchaseOrderId]);
    const [locked] = lockOrders.mock.invocationCallOrder;
    expect(locked).toBeLessThan(releaseOrder.mock.invocationCallOrder[0]);
    expect(locked).toBeLessThan(tx.select.mock.invocationCallOrder[0]);
  });

  it('keeps the order untouched when the payment request is already paid', async () => {
    releaseOrder.mockRejectedValue(
      new AppException(ErrorCode.E284, HttpStatus.CONFLICT),
    );

    expect(
      await errorOf(
        service.cancelPurchaseOrder(purchaseOrderId, { reason: 'x' }, userId),
      ),
    ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E284 });
    expect(updatesOf(purchaseOrders)).toEqual([]);
  });

  describe('draft receipts of the order', () => {
    it('drops the lines of the order and cancels a receipt left with no line', async () => {
      queueTxSelects([{ id: 'draft-receipt-id' }], [], [], [{ total: 0 }]);

      await service.cancelPurchaseOrder(
        purchaseOrderId,
        { reason: 'x' },
        userId,
      );

      expect(deletesOf(inventoryReceiptItems)).toHaveLength(1);
      expect(updatesOf(inventoryReceipts)).toEqual([
        { status: InventoryDocumentStatus.CANCELLED },
      ]);
    });

    it('touches no receipt when the order has no draft receipt', async () => {
      await service.cancelPurchaseOrder(
        purchaseOrderId,
        { reason: 'x' },
        userId,
      );

      expect(deletesOf(inventoryReceiptItems)).toHaveLength(0);
      expect(updatesOf(inventoryReceipts)).toEqual([]);
    });
  });

  describe('the quotation behind the order', () => {
    it.each([
      ['has no quotation', { quotationId: null, quotation: null }],
      [
        'is not approved any more',
        { quotation: { status: PurchaseQuotationStatus.CANCELLED } },
      ],
    ])('is left alone when the order %s', async (_label, patch) => {
      findPurchaseOrder.mockResolvedValue(cancellableOrder(patch));

      await service.cancelPurchaseOrder(
        purchaseOrderId,
        { reason: 'x', reopenQuotation: true },
        userId,
      );

      expect(updatesOf(purchaseQuotations)).toEqual([]);
      expect(deletesOf(purchaseOrders)).toHaveLength(0);
    });

    it('stays approved while another order of the quotation is still active', async () => {
      queueTxSelects([], [{ total: 1 }]);

      await service.cancelPurchaseOrder(
        purchaseOrderId,
        { reason: 'x' },
        userId,
      );

      expect(updatesOf(purchaseQuotations)).toEqual([]);
    });

    it('is cancelled with the order code and reason when this was its last active order', async () => {
      queueTxSelects([], [{ total: 0 }]);

      await service.cancelPurchaseOrder(
        purchaseOrderId,
        { reason: 'Không mua nữa' },
        userId,
      );

      expect(updatesOf(purchaseQuotations)).toEqual([
        {
          status: PurchaseQuotationStatus.CANCELLED,
          cancelledBy: userId,
          cancelledAt: expect.any(Date) as Date,
          cancellationReason: `Huỷ đơn đặt hàng NCC ${orderCode}: Không mua nữa`,
        },
      ]);
    });

    it('is treated as not reopened when reopenQuotation is false', async () => {
      queueTxSelects([], [{ total: 0 }]);

      await service.cancelPurchaseOrder(
        purchaseOrderId,
        { reason: 'x', reopenQuotation: false },
        userId,
      );

      expect(updatesOf(purchaseQuotations)).toEqual([
        expect.objectContaining({ status: PurchaseQuotationStatus.CANCELLED }),
      ]);
      expect(updatesOf(purchaseQuotationItemSuppliers)).toEqual([]);
    });

    it('rejects reopening while another order of the quotation is ORDERED with 409 E133', async () => {
      queueTxSelects([], [{ id: 'other-order-id', code: 'DMH-2026-0002' }]);

      expect(
        await errorOf(
          service.cancelPurchaseOrder(
            purchaseOrderId,
            { reason: 'x', reopenQuotation: true },
            userId,
          ),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E133 });
      expect(updatesOf(purchaseQuotations)).toEqual([]);
      expect(updatesOf(purchaseQuotationItemSuppliers)).toEqual([]);
    });

    it('is reverted to DRAFT with no winner and no pending order when reopened', async () => {
      queueTxSelects([], []);

      await service.cancelPurchaseOrder(
        purchaseOrderId,
        { reason: 'Sửa giá', reopenQuotation: true },
        userId,
      );

      expect(deletesOf(purchaseOrders)).toHaveLength(1);
      expect(updatesOf(purchaseQuotationItemSuppliers)).toEqual([
        { selectedBy: null, selectedAt: null },
      ]);
      expect(updatesOf(purchaseQuotations)).toEqual([
        {
          status: PurchaseQuotationStatus.DRAFT,
          approvedBy: null,
          approvedAt: null,
        },
      ]);
    });
  });

  describe('hasOrderedOrdersForQuotation', () => {
    it.each([
      [1, true],
      [0, false],
    ])('answers for %s ordered orders', async (total, expected) => {
      mockDb.select.mockReturnValue(chainable([{ total }]));

      expect(await service.hasOrderedOrdersForQuotation(quotationId)).toBe(
        expected,
      );
    });
  });

  describe('deletePendingOrdersByQuotation', () => {
    it('deletes through the given transaction and not through the shared partner', async () => {
      await service.deletePendingOrdersByQuotation(tx as never, quotationId);

      expect(deletesOf(purchaseOrders)).toHaveLength(1);
    });
  });
});
