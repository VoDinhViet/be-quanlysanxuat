import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { vnToday } from '../../common/utils/time.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  InventoryDocumentStatus,
  inventoryReceiptCorrections,
  inventoryReceiptItems,
  InventoryReceiptType,
  InventoryReferenceType,
  InventoryTransactionType,
  PaymentRequestStatus,
  purchaseOrderItems,
  PurchaseOrderStatus,
  StockQualityStatus,
} from '../../database/schemas/index.js';
import type { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { PaymentRequestItemsService } from '../payment-requests/payment-request-items.service.js';
import { lockPurchaseOrders } from '../purchase-orders/purchase-order-lock.js';
import { getReceivedQuantityByPurchaseOrderItemId } from '../purchase-orders/purchase-order-received-quantity.query.js';
import { getBilledQuotationQuantityByPurchaseOrderItemId } from '../purchase-orders/purchase-orders.query.js';
import { getCorrectionRangeByReceiptItemId } from './inventory-receipt-corrections.query.js';
import { InventoryReceiptCorrectionsService } from './inventory-receipt-corrections.service.js';
import type { CorrectReceiptItemReq } from './schemas/correct-receipt-item.req.schema.js';

vi.mock('./inventory-receipt-corrections.query.js', async () => ({
  ...(await vi.importActual<object>(
    './inventory-receipt-corrections.query.js',
  )),
  getCorrectionRangeByReceiptItemId: vi.fn(),
}));
vi.mock(
  '../purchase-orders/purchase-order-received-quantity.query.js',
  async () => ({
    ...(await vi.importActual<object>(
      '../purchase-orders/purchase-order-received-quantity.query.js',
    )),
    getReceivedQuantityByPurchaseOrderItemId: vi.fn(),
  }),
);
vi.mock('../purchase-orders/purchase-orders.query.js', async () => ({
  ...(await vi.importActual<object>(
    '../purchase-orders/purchase-orders.query.js',
  )),
  getBilledQuotationQuantityByPurchaseOrderItemId: vi.fn(),
}));
vi.mock('../purchase-orders/purchase-order-lock.js', () => ({
  lockPurchaseOrders: vi.fn(),
}));

const receiptId = 'receipt-id';
const receiptItemId = 'receipt-item-id';
const purchaseOrderItemId = 'purchase-order-item-id';
const userId = 'user-id';
const reason = 'Đếm nhầm';

const receiptLine = {
  itemId: 'item-id',
  quantity: 10,
  quotationQuantity: null as number | null,
  qualityStatus: StockQualityStatus.OK,
  purchaseOrderItemId: purchaseOrderItemId as string | null,
  orderedQuantity: 20 as number | null,
  originalQuantity: null as number | null,
  quotationUnit: null as string | null,
  purchaseOrderId: 'purchase-order-id' as string | null,
  purchaseOrderStatus: PurchaseOrderStatus.ORDERED,
  closedAt: null as Date | null,
  receiptStatus: InventoryDocumentStatus.POSTED,
  receiptType: InventoryReceiptType.PURCHASE,
};
const closedAt = new Date('2026-12-01T00:00:00Z');

describe('InventoryReceiptCorrectionsService', () => {
  let service: InventoryReceiptCorrectionsService;
  let tx: { select: Mock; update: Mock; insert: Mock };
  let setValues: Mock;
  let insertValues: Mock;
  let postDocument: Mock;
  let absorbReceiptLineDecrease: Mock;
  const lockOrders = vi.mocked(lockPurchaseOrders);
  const correctionRange = vi.mocked(getCorrectionRangeByReceiptItemId);
  const receivedByLine = vi.mocked(getReceivedQuantityByPurchaseOrderItemId);
  const billedByLine = vi.mocked(
    getBilledQuotationQuantityByPurchaseOrderItemId,
  );

  const stubLine = (
    changes: Partial<typeof receiptLine> = {},
    paymentStatuses: PaymentRequestStatus[] = [],
  ) => {
    const line = { ...receiptLine, ...changes };
    tx.select.mockImplementation((columns: object) =>
      chainable(
        'receiptStatus' in columns
          ? [line]
          : paymentStatuses.map((status) => ({ status })),
      ),
    );
  };
  const correct = (body: Partial<CorrectReceiptItemReq> = {}) =>
    service.correctReceiptItem(
      receiptId,
      receiptItemId,
      { quantity: 8, reason, ...body },
      userId,
    );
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
  const expectNothingWritten = () => {
    expect(tx.insert).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
    expect(postDocument).not.toHaveBeenCalled();
    expect(absorbReceiptLineDecrease).not.toHaveBeenCalled();
  };

  beforeEach(async () => {
    setValues = chainableMock(undefined);
    insertValues = chainableMock(undefined);
    tx = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
      insert: vi.fn(() => ({ values: insertValues })),
    };
    postDocument = vi.fn().mockResolvedValue(undefined);
    absorbReceiptLineDecrease = vi.fn().mockResolvedValue(undefined);
    lockOrders.mockReset().mockResolvedValue([]);
    correctionRange.mockReset();
    correctionRange.mockResolvedValue(
      new Map([[receiptItemId, { min: 0, max: 20 }]]),
    );
    receivedByLine.mockResolvedValue(new Map());
    billedByLine.mockResolvedValue(new Map());

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryReceiptCorrectionsService,
        {
          provide: getDrizzleToken(),
          useValue: {
            transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
              callback(tx),
            ),
          },
        },
        { provide: InventoryPostingService, useValue: { postDocument } },
        {
          provide: PaymentRequestItemsService,
          useValue: { absorbReceiptLineDecrease },
        },
      ],
    }).compile();
    service = moduleRef.get(InventoryReceiptCorrectionsService);
    stubLine();
  });

  describe('which receipt lines can be corrected', () => {
    it('rejects an unknown receipt line with 404 E100', async () => {
      tx.select.mockReturnValue(chainable([]));

      expect(await errorOf(correct())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E100,
      });
      expectNothingWritten();
    });

    it.each([
      [
        'a receipt that is not posted',
        { receiptStatus: InventoryDocumentStatus.DRAFT },
      ],
      [
        'a receipt that is not a purchase',
        { receiptType: InventoryReceiptType.PRODUCTION },
      ],
      [
        'a cancelled purchase order',
        { purchaseOrderStatus: PurchaseOrderStatus.CANCELLED },
      ],
      [
        'a line without a purchase order',
        {
          purchaseOrderId: null,
          purchaseOrderItemId: null,
          orderedQuantity: null,
        },
      ],
    ])('rejects %s with 409 E389', async (_label, changes) => {
      stubLine(changes);

      expect(await errorOf(correct())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E389,
      });
      expectNothingWritten();
    });

    it.each([PaymentRequestStatus.PENDING, PaymentRequestStatus.PAID])(
      'rejects a line on a %s payment request with 409 E391',
      async (status) => {
        stubLine({}, [PaymentRequestStatus.REJECTED, status]);

        expect(await errorOf(correct())).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E391,
        });
        expectNothingWritten();
      },
    );

    it('allows a line whose payment request was rejected', async () => {
      stubLine({}, [PaymentRequestStatus.REJECTED]);

      await correct();

      expect(updatesOf(inventoryReceiptItems)).toHaveLength(1);
    });
  });

  describe('while other users change the same order', () => {
    it('locks the purchase order before it writes anything', async () => {
      await correct();

      expect(lockOrders).toHaveBeenCalledWith(tx, ['purchase-order-id']);
      expect(lockOrders.mock.invocationCallOrder[0]).toBeLessThan(
        tx.insert.mock.invocationCallOrder[0],
      );
    });

    it('rejects with 409 E389 when the order was cancelled while waiting for the lock', async () => {
      lockOrders.mockImplementation(() => {
        stubLine({ purchaseOrderStatus: PurchaseOrderStatus.CANCELLED });
        return Promise.resolve([]);
      });

      expect(await errorOf(correct())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E389,
      });
      expectNothingWritten();
    });
  });

  describe('allowed quantity', () => {
    it('rejects a line with a quotation unit but no quotation quantity with 422 E315', async () => {
      stubLine({ quotationUnit: 'kg', quotationQuantity: 5 });

      expect(await errorOf(correct())).toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E315,
      });
      expectNothingWritten();
    });

    it.each([
      ['below the returned quantity', 2.9],
      ['above the remaining order quantity', 12.1],
    ])('rejects a quantity %s with 400 E390', async (_label, quantity) => {
      correctionRange.mockResolvedValue(
        new Map([[receiptItemId, { min: 3, max: 12 }]]),
      );

      expect(await errorOf(correct({ quantity }))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E390,
      });
      expectNothingWritten();
    });

    it.each([3, 12])('accepts the limit %s itself', async (quantity) => {
      correctionRange.mockResolvedValue(
        new Map([[receiptItemId, { min: 3, max: 12 }]]),
      );

      await correct({ quantity });

      expect(updatesOf(inventoryReceiptItems)).toEqual([
        { quantity, quotationQuantity: null },
      ]);
    });

    it.each([
      ['the ordered quantity of an open order', null, 20],
      ['the original quantity of an order closed early', 30, 30],
    ])(
      'measures the range against %s',
      async (_label, originalQuantity, orderedQuantity) => {
        stubLine({ originalQuantity });

        await correct();

        expect(correctionRange).toHaveBeenCalledWith(tx, [
          expect.objectContaining({
            receiptItemId,
            purchaseOrderItemId,
            quantity: 10,
            orderedQuantity,
          }),
        ]);
      },
    );
  });

  describe('what a correction writes', () => {
    it('keeps the difference and the reason, and sets the new quantity on the line', async () => {
      await correct({ quantity: 8 });

      expect(tx.insert).toHaveBeenCalledWith(inventoryReceiptCorrections);
      expect(insertValues).toHaveBeenCalledWith({
        inventoryReceiptItemId: receiptItemId,
        quantityDelta: -2,
        quotationQuantityDelta: null,
        reason,
        createdBy: userId,
      });
      expect(updatesOf(inventoryReceiptItems)).toEqual([
        { quantity: 8, quotationQuantity: null },
      ]);
    });

    it('corrects the quotation quantity of a line that has a quotation unit', async () => {
      stubLine({ quotationUnit: 'kg', quotationQuantity: 5 });

      await correct({ quantity: 8, quotationQuantity: 4.2 });

      expect(insertValues).toHaveBeenCalledWith(
        expect.objectContaining({
          quantityDelta: -2,
          quotationQuantityDelta: -0.8,
        }),
      );
      expect(updatesOf(inventoryReceiptItems)).toEqual([
        { quantity: 8, quotationQuantity: 4.2 },
      ]);
    });

    it('ignores a quotation quantity on a line without a quotation unit', async () => {
      await correct({ quantity: 8, quotationQuantity: 4 });

      expect(updatesOf(inventoryReceiptItems)).toEqual([
        { quantity: 8, quotationQuantity: null },
      ]);
    });

    it('rounds decimal differences to four places', async () => {
      stubLine({ quantity: 0.3 });

      await correct({ quantity: 0.1 });

      expect(insertValues).toHaveBeenCalledWith(
        expect.objectContaining({ quantityDelta: -0.2 }),
      );
    });

    it.each([
      [
        'an increase as adjustment in',
        12,
        InventoryTransactionType.ADJUSTMENT_IN,
      ],
      [
        'a decrease as adjustment out',
        8,
        InventoryTransactionType.ADJUSTMENT_OUT,
      ],
    ])('posts %s to stock', async (_label, quantity, type) => {
      await correct({ quantity });

      expect(postDocument).toHaveBeenCalledTimes(1);
      expect(postDocument).toHaveBeenCalledWith(tx, {
        referenceType: InventoryReferenceType.INVENTORY_RECEIPT,
        referenceId: receiptId,
        transactionDate: vnToday(),
        createdBy: userId,
        lines: [
          {
            itemId: 'item-id',
            qualityStatus: StockQualityStatus.OK,
            signedQuantity: quantity - 10,
            type,
          },
        ],
      });
    });

    it('leaves stock alone when only the quotation quantity changes', async () => {
      stubLine({ quotationUnit: 'kg', quotationQuantity: 5 });

      await correct({ quantity: 10, quotationQuantity: 4 });

      expect(postDocument).not.toHaveBeenCalled();
      expect(insertValues).toHaveBeenCalledWith(
        expect.objectContaining({
          quantityDelta: 0,
          quotationQuantityDelta: -1,
        }),
      );
    });

    it('passes the change on to the open payment requests of the line', async () => {
      await correct();

      expect(absorbReceiptLineDecrease).toHaveBeenCalledWith(
        tx,
        receiptItemId,
        userId,
        'Giảm SL do kho điều chỉnh SL nhập',
      );
    });
  });

  describe('purchase order closed early', () => {
    it('leaves the order line of an open order alone', async () => {
      receivedByLine.mockResolvedValue(new Map([[purchaseOrderItemId, 8]]));

      await correct();

      expect(updatesOf(purchaseOrderItems)).toEqual([]);
    });

    it('sets the order line to what was received and notes why', async () => {
      stubLine({ closedAt });
      receivedByLine.mockResolvedValue(new Map([[purchaseOrderItemId, 8]]));

      await correct();

      const [lineUpdate] = updatesOf(purchaseOrderItems) as [
        Record<string, unknown>,
      ];
      expect(lineUpdate).toMatchObject({
        quantity: 8,
        quantityAdjustmentReason: `Đóng sớm, điều chỉnh SL nhập: nhận 8. ${reason}`,
      });
      expect(lineUpdate).toHaveProperty('originalQuantity');
      expect(lineUpdate).not.toHaveProperty('quotationQuantity');
    });

    it('sets the quotation quantity of the order line to the billed quantity', async () => {
      stubLine({ closedAt, quotationUnit: 'kg', quotationQuantity: 5 });
      receivedByLine.mockResolvedValue(new Map([[purchaseOrderItemId, 8]]));
      billedByLine.mockResolvedValue(new Map([[purchaseOrderItemId, 4]]));

      await correct({ quotationQuantity: 4 });

      expect(updatesOf(purchaseOrderItems)).toEqual([
        expect.objectContaining({ quantity: 8, quotationQuantity: 4 }),
      ]);
    });

    it('keeps the order line when nothing is received any more', async () => {
      stubLine({ closedAt });

      await correct({ quantity: 0 });

      expect(updatesOf(purchaseOrderItems)).toEqual([]);
      expect(updatesOf(inventoryReceiptItems)).toHaveLength(1);
    });

    it('cuts the adjustment note to the 500 characters of the column', async () => {
      stubLine({ closedAt });
      receivedByLine.mockResolvedValue(new Map([[purchaseOrderItemId, 8]]));

      await correct({ reason: 'x'.repeat(500) });

      const [lineUpdate] = updatesOf(purchaseOrderItems) as [
        { quantityAdjustmentReason: string },
      ];
      expect(lineUpdate.quantityAdjustmentReason).toHaveLength(500);
    });
  });
});
