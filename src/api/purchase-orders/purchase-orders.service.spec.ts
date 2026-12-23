import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  Currency,
  PaymentTerm,
  PurchaseOrderStatus,
  PurchaseQuotationStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { getOnHandQuantityByItemId } from '../inventory/item-stock.query.js';
import { PaymentRequestItemsService } from '../payment-requests/payment-request-items.service.js';
import { PaymentRequestsService } from '../payment-requests/payment-requests.service.js';
import { PurchaseOrderProgress } from './purchase-orders.constant.js';
import { getReceivedQuantityByPurchaseOrderItemId } from './purchase-order-received-quantity.query.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';

vi.mock('../inventory/item-stock.query.js', async () => ({
  ...(await vi.importActual<object>('../inventory/item-stock.query.js')),
  getOnHandQuantityByItemId: vi.fn(),
}));
vi.mock('./purchase-order-received-quantity.query.js', async () => ({
  ...(await vi.importActual<object>(
    './purchase-order-received-quantity.query.js',
  )),
  getReceivedQuantityByPurchaseOrderItemId: vi.fn(),
}));

const purchaseOrderId = 'purchase-order-id';
const purchaseOrderItemId = 'purchase-order-item-id';
const userId = 'user-id';

type StoredLine = {
  id: string;
  quantity: number;
  unitPrice: number | null;
  quotationQuantity: number | null;
};

const storedLine = (overrides: Partial<StoredLine> = {}) => ({
  id: purchaseOrderItemId,
  quantity: 10,
  unitPrice: 1000 as number | null,
  quotationUnit: null,
  quotationQuantity: null as number | null,
  vatPercent: 10,
  quantityAdjustmentReason: null,
  note: null,
  purchaseRequestItem: {
    id: 'purchase-request-item-id',
    quantity: 10,
    note: null,
    item: {
      id: 'item-id',
      code: 'VT-1',
      revision: 'A',
      name: 'Vật tư 1',
      unit: { id: 'unit-id', code: 'BO', name: 'Bộ' },
      imageFile: null,
    },
    purchaseRequest: {
      id: 'purchase-request-id',
      code: 'DNMH-2026-0001',
      neededDate: new Date('2026-12-20T00:00:00Z'),
    },
  },
  ...overrides,
});

const storedPurchaseOrder = (overrides: Record<string, unknown> = {}) => ({
  id: purchaseOrderId,
  code: 'DMH-2026-0001',
  status: PurchaseOrderStatus.ORDERED,
  quotationId: 'quotation-id',
  quotation: {
    id: 'quotation-id',
    code: 'BG-2026-0001',
    status: PurchaseQuotationStatus.APPROVED,
  },
  supplier: { id: 'supplier-id', code: 'NCC001', name: 'Nhà cung cấp A' },
  orderDate: new Date('2026-11-30T00:00:00Z'),
  expectedDate: null,
  assignedUser: null,
  paymentTerm: null,
  note: null,
  ordererBy: null,
  orderedAt: null,
  cancellerBy: null,
  cancelledAt: null,
  cancellationReason: null,
  closerBy: null,
  closedAt: null,
  closureReason: null,
  creatorBy: null,
  createdAt: new Date('2026-11-30T03:00:00Z'),
  updatedAt: new Date('2026-11-30T03:00:00Z'),
  currency: Currency.VND,
  exchangeRate: 1,
  otherCost: 500,
  otherCostNote: null,
  advancePaymentAmount: 2000,
  advancePaymentNote: null,
  items: [storedLine()],
  ...overrides,
});

describe('PurchaseOrdersService reads and edits', () => {
  let service: PurchaseOrdersService;
  let findPurchaseOrder: Mock;
  let findPurchaseOrderItem: Mock;
  let findPurchaseOrderItems: Mock;
  let findUser: Mock;
  let selectBlockers: Mock;
  let mockDb: {
    query: Record<string, Record<string, Mock>>;
    select: Mock;
    update: Mock;
    transaction: Mock;
  };
  let updatedValues: Mock;
  const receivedByLine = vi.mocked(getReceivedQuantityByPurchaseOrderItemId);
  const onHandByItem = vi.mocked(getOnHandQuantityByItemId);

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

  beforeEach(async () => {
    findPurchaseOrder = vi.fn();
    findPurchaseOrderItem = vi.fn();
    findPurchaseOrderItems = vi.fn().mockResolvedValue([]);
    findUser = vi.fn().mockResolvedValue({ id: 'assignee-id' });
    selectBlockers = chainableMock([]);
    updatedValues = chainableMock([{ id: purchaseOrderId }]);
    mockDb = {
      query: {
        purchaseOrders: { findFirst: findPurchaseOrder },
        purchaseOrderItems: {
          findFirst: findPurchaseOrderItem,
          findMany: findPurchaseOrderItems,
        },
        users: { findFirst: findUser },
      },
      select: selectBlockers,
      update: vi.fn(() => ({ set: updatedValues })),
      transaction: vi.fn((run: (tx: unknown) => unknown) => run(mockDb)),
    };
    receivedByLine.mockResolvedValue(new Map());
    onHandByItem.mockResolvedValue(new Map());

    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseOrdersService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PaymentRequestItemsService, useValue: {} },
        {
          provide: PaymentRequestsService,
          useValue: {
            calculateSettledAmounts: vi
              .fn()
              .mockResolvedValue({ items: [], totalAmount: 0 }),
          },
        },
      ],
    }).compile();
    service = moduleRef.get(PurchaseOrdersService);
  });

  describe('getPurchaseOrder', () => {
    it('rejects an unknown purchase order with 404 E121', async () => {
      findPurchaseOrder.mockResolvedValue(undefined);

      expect(await errorOf(service.getPurchaseOrder(purchaseOrderId))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E121,
      });
    });

    it('prices a line by its quotation quantity and adds VAT and other cost', async () => {
      findPurchaseOrder.mockResolvedValue(
        storedPurchaseOrder({
          items: [
            storedLine({ quantity: 10, unitPrice: 1000 }),
            storedLine({
              id: 'second-line-id',
              quantity: 4,
              unitPrice: 500,
              quotationQuantity: 3,
            }),
          ],
        }),
      );

      const purchaseOrder = await service.getPurchaseOrder(purchaseOrderId);

      expect(purchaseOrder).toMatchObject({
        subtotal: 11500,
        vatAmount: 1150,
        otherCost: 500,
        totalAmount: 13150,
        balanceDue: 11150,
      });
    });

    it('treats a line without a unit price as worth nothing', async () => {
      findPurchaseOrder.mockResolvedValue(
        storedPurchaseOrder({
          items: [storedLine({ unitPrice: null })],
          otherCost: 0,
          advancePaymentAmount: 0,
        }),
      );

      const purchaseOrder = await service.getPurchaseOrder(purchaseOrderId);

      expect(purchaseOrder).toMatchObject({ subtotal: 0, totalAmount: 0 });
    });

    it.each([
      [
        PurchaseOrderStatus.PENDING_CONFIRMATION,
        6,
        PurchaseOrderProgress.PENDING_CONFIRMATION,
      ],
      [PurchaseOrderStatus.CANCELLED, 6, PurchaseOrderProgress.CANCELLED],
      [PurchaseOrderStatus.ORDERED, 0, PurchaseOrderProgress.ORDERED],
      [PurchaseOrderStatus.ORDERED, 6, PurchaseOrderProgress.RECEIVING],
      [PurchaseOrderStatus.ORDERED, 10, PurchaseOrderProgress.COMPLETED],
      [PurchaseOrderStatus.ORDERED, 12, PurchaseOrderProgress.COMPLETED],
    ])(
      'reports a %s order that received %s of 10 as %s',
      async (status, receivedQuantity, progress) => {
        findPurchaseOrder.mockResolvedValue(storedPurchaseOrder({ status }));
        receivedByLine.mockResolvedValue(
          new Map([[purchaseOrderItemId, receivedQuantity]]),
        );

        const purchaseOrder = await service.getPurchaseOrder(purchaseOrderId);

        expect(purchaseOrder.progress).toBe(progress);
      },
    );

    it('puts the received quantity, the stock on hand and the needed date on each line', async () => {
      findPurchaseOrder.mockResolvedValue(storedPurchaseOrder());
      receivedByLine.mockResolvedValue(new Map([[purchaseOrderItemId, 4]]));
      onHandByItem.mockResolvedValue(new Map([['item-id', 25]]));

      const purchaseOrder = await service.getPurchaseOrder(purchaseOrderId);

      expect(purchaseOrder.items[0]).toMatchObject({
        id: purchaseOrderItemId,
        receivedQuantity: 4,
        onHand: 25,
        neededDate: new Date('2026-12-20T00:00:00Z'),
      });
    });

    it('allows closing early a partly received order with no unposted receipt', async () => {
      findPurchaseOrder.mockResolvedValue(storedPurchaseOrder());
      receivedByLine.mockResolvedValue(new Map([[purchaseOrderItemId, 4]]));

      const purchaseOrder = await service.getPurchaseOrder(purchaseOrderId);

      expect(purchaseOrder).toMatchObject({
        canClose: true,
        closeBlockedBy: [],
      });
    });

    it('lists the unposted receipt that blocks closing early', async () => {
      findPurchaseOrder.mockResolvedValue(storedPurchaseOrder());
      receivedByLine.mockResolvedValue(new Map([[purchaseOrderItemId, 4]]));
      mockDb.select.mockReturnValueOnce(
        chainable([{ id: 'receipt-id', code: 'PNK-1' }]),
      );

      const purchaseOrder = await service.getPurchaseOrder(purchaseOrderId);

      expect(purchaseOrder).toMatchObject({
        canClose: false,
        closeBlockedBy: [{ id: 'receipt-id', code: 'PNK-1' }],
      });
    });

    it('lists the confirmed receipt that blocks cancelling', async () => {
      findPurchaseOrder.mockResolvedValue(storedPurchaseOrder());
      receivedByLine.mockResolvedValue(new Map());
      mockDb.select
        .mockReturnValueOnce(chainable([]))
        .mockReturnValueOnce(chainable([{ id: 'receipt-id', code: 'PNK-1' }]));

      const purchaseOrder = await service.getPurchaseOrder(purchaseOrderId);

      expect(purchaseOrder.cancelBlockedBy).toEqual([
        { id: 'receipt-id', code: 'PNK-1' },
      ]);
    });

    it.each([
      ['an order that received nothing', new Map<string, number>()],
      [
        'an order that received everything',
        new Map([[purchaseOrderItemId, 10]]),
      ],
    ])('does not allow closing early %s', async (_label, receivedMap) => {
      findPurchaseOrder.mockResolvedValue(storedPurchaseOrder());
      receivedByLine.mockResolvedValue(receivedMap);

      const purchaseOrder = await service.getPurchaseOrder(purchaseOrderId);

      expect(purchaseOrder.canClose).toBe(false);
    });

    it('does not allow closing early an order already closed', async () => {
      findPurchaseOrder.mockResolvedValue(
        storedPurchaseOrder({ closedAt: new Date('2026-12-01T00:00:00Z') }),
      );
      receivedByLine.mockResolvedValue(new Map([[purchaseOrderItemId, 4]]));

      const purchaseOrder = await service.getPurchaseOrder(purchaseOrderId);

      expect(purchaseOrder.canClose).toBe(false);
    });

    it('allows reopening the quotation of an approved quotation with no other ordered order', async () => {
      findPurchaseOrder.mockResolvedValue(storedPurchaseOrder());

      const purchaseOrder = await service.getPurchaseOrder(purchaseOrderId);

      expect(purchaseOrder).toMatchObject({
        canReopenQuotation: true,
        reopenBlockedBy: [],
      });
    });

    it('names the other ordered order that blocks reopening the quotation', async () => {
      findPurchaseOrder.mockResolvedValue(storedPurchaseOrder());
      mockDb.select.mockReturnValueOnce(
        chainable([{ id: 'other-order-id', code: 'DMH-2026-0002' }]),
      );

      const purchaseOrder = await service.getPurchaseOrder(purchaseOrderId);

      expect(purchaseOrder).toMatchObject({
        canReopenQuotation: false,
        reopenBlockedBy: [{ id: 'other-order-id', code: 'DMH-2026-0002' }],
      });
    });

    it.each([
      [
        'a cancelled order',
        {
          status: PurchaseOrderStatus.CANCELLED,
        },
      ],
      [
        'an order whose quotation is no longer approved',
        {
          quotation: {
            id: 'quotation-id',
            code: 'BG-2026-0001',
            status: PurchaseQuotationStatus.DRAFT,
          },
        },
      ],
      ['an order with no quotation', { quotationId: null, quotation: null }],
    ])(
      'does not allow reopening the quotation of %s',
      async (_label, patch) => {
        findPurchaseOrder.mockResolvedValue(storedPurchaseOrder(patch));

        const purchaseOrder = await service.getPurchaseOrder(purchaseOrderId);

        expect(purchaseOrder).toMatchObject({
          canReopenQuotation: false,
          reopenBlockedBy: [],
        });
      },
    );

    it('reports a null quotation status when the order has no quotation', async () => {
      findPurchaseOrder.mockResolvedValue(
        storedPurchaseOrder({ quotationId: null, quotation: null }),
      );

      const purchaseOrder = await service.getPurchaseOrder(purchaseOrderId);

      expect(purchaseOrder.quotationStatus).toBeNull();
    });
  });

  describe('updatePurchaseOrder', () => {
    it('rejects an unknown purchase order with 404 E121 and writes nothing', async () => {
      findPurchaseOrder.mockResolvedValue(undefined);

      expect(
        await errorOf(
          service.updatePurchaseOrder(purchaseOrderId, { note: 'x' }),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E121 });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it.each([PurchaseOrderStatus.ORDERED, PurchaseOrderStatus.CANCELLED])(
      'rejects editing a %s order with 409 E122 and writes nothing',
      async (status) => {
        findPurchaseOrder.mockResolvedValue({ id: purchaseOrderId, status });

        expect(
          await errorOf(
            service.updatePurchaseOrder(purchaseOrderId, { note: 'x' }),
          ),
        ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E122 });
        expect(mockDb.update).not.toHaveBeenCalled();
      },
    );

    it('rejects an expected date in the past with 422 E338 and writes nothing', async () => {
      findPurchaseOrder.mockResolvedValue({
        id: purchaseOrderId,
        status: PurchaseOrderStatus.PENDING_CONFIRMATION,
      });

      expect(
        await errorOf(
          service.updatePurchaseOrder(purchaseOrderId, {
            expectedDate: new Date('2020-01-01T00:00:00Z'),
          }),
        ),
      ).toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E338,
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('rejects an unknown assignee with 404 E136 and writes nothing', async () => {
      findPurchaseOrder.mockResolvedValue({
        id: purchaseOrderId,
        status: PurchaseOrderStatus.PENDING_CONFIRMATION,
      });
      findUser.mockResolvedValue(undefined);

      expect(
        await errorOf(
          service.updatePurchaseOrder(purchaseOrderId, {
            assignedUserId: 'missing-user-id',
          }),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E136 });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('writes the given fields of a pending order', async () => {
      findPurchaseOrder.mockResolvedValue({
        id: purchaseOrderId,
        status: PurchaseOrderStatus.PENDING_CONFIRMATION,
        currency: Currency.VND,
      });
      const body = {
        assignedUserId: 'assignee-id',
        paymentTerm: PaymentTerm.NET_90,
        otherCost: 1500,
      };

      await service.updatePurchaseOrder(purchaseOrderId, body);

      expect(updatedValues).toHaveBeenCalledWith(body);
    });

    it('does not look the assignee up when none is given or when it is cleared', async () => {
      findPurchaseOrder.mockResolvedValue({
        id: purchaseOrderId,
        status: PurchaseOrderStatus.PENDING_CONFIRMATION,
      });

      await service.updatePurchaseOrder(purchaseOrderId, { note: 'x' });
      await service.updatePurchaseOrder(purchaseOrderId, {
        assignedUserId: null,
      });

      expect(findUser).not.toHaveBeenCalled();
    });

    it('answers an empty body without a write instead of failing on an empty set', async () => {
      findPurchaseOrder.mockResolvedValue({
        id: purchaseOrderId,
        status: PurchaseOrderStatus.PENDING_CONFIRMATION,
      });

      await service.updatePurchaseOrder(purchaseOrderId, {});
      await service.updatePurchaseOrder(purchaseOrderId, { note: undefined });

      expect(mockDb.update).not.toHaveBeenCalled();
    });
  });

  describe('updatePurchaseOrderItem', () => {
    beforeEach(() => {
      findPurchaseOrder.mockResolvedValue({
        id: purchaseOrderId,
        status: PurchaseOrderStatus.PENDING_CONFIRMATION,
      });
      findPurchaseOrderItem.mockResolvedValue({
        id: purchaseOrderItemId,
        quotationUnit: null,
        purchaseOrder: { currency: Currency.VND },
      });
    });

    it('rejects an unknown purchase order with 404 E121 before looking at the line', async () => {
      findPurchaseOrder.mockResolvedValue(undefined);

      expect(
        await errorOf(
          service.updatePurchaseOrderItem(
            purchaseOrderId,
            purchaseOrderItemId,
            {
              quantity: 2,
            },
          ),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E121 });
      expect(findPurchaseOrderItem).not.toHaveBeenCalled();
    });

    it('rejects editing a line of an ordered order with 409 E122', async () => {
      findPurchaseOrder.mockResolvedValue({
        id: purchaseOrderId,
        status: PurchaseOrderStatus.ORDERED,
      });

      expect(
        await errorOf(
          service.updatePurchaseOrderItem(
            purchaseOrderId,
            purchaseOrderItemId,
            {
              quantity: 2,
            },
          ),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E122 });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('rejects a line of another order with 404 E123 and writes nothing', async () => {
      findPurchaseOrderItem.mockResolvedValue(undefined);

      expect(
        await errorOf(
          service.updatePurchaseOrderItem(
            purchaseOrderId,
            purchaseOrderItemId,
            {
              quantity: 2,
            },
          ),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E123 });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('rejects a quotation quantity on a line with no quotation unit with 422 E316', async () => {
      expect(
        await errorOf(
          service.updatePurchaseOrderItem(
            purchaseOrderId,
            purchaseOrderItemId,
            {
              quotationQuantity: 3,
            },
          ),
        ),
      ).toEqual({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: ErrorCode.E316,
      });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('accepts a quotation quantity on a line that has a quotation unit', async () => {
      findPurchaseOrderItem.mockResolvedValue({
        id: purchaseOrderItemId,
        quotationUnit: 'Thùng',
        purchaseOrder: { currency: Currency.VND },
      });

      await service.updatePurchaseOrderItem(
        purchaseOrderId,
        purchaseOrderItemId,
        { quotationQuantity: 3 },
      );

      expect(updatedValues).toHaveBeenCalledWith({ quotationQuantity: 3 });
    });

    it('writes the quantity, the price and the adjustment reason of a line', async () => {
      const body = {
        quantity: 8,
        unitPrice: 1200,
        quantityAdjustmentReason: 'Giảm theo tồn kho',
      };

      await service.updatePurchaseOrderItem(
        purchaseOrderId,
        purchaseOrderItemId,
        body,
      );

      expect(updatedValues).toHaveBeenCalledWith(body);
    });

    it('answers an empty body without a write', async () => {
      await service.updatePurchaseOrderItem(
        purchaseOrderId,
        purchaseOrderItemId,
        {},
      );

      expect(mockDb.update).not.toHaveBeenCalled();
    });
  });

  describe('confirmPurchaseOrder', () => {
    const readyOrder = {
      expectedDate: new Date('2026-12-30T00:00:00Z'),
      paymentTerm: PaymentTerm.NET_30,
    };

    const stubReads = (status: PurchaseOrderStatus, order: unknown) => {
      findPurchaseOrder
        .mockResolvedValueOnce({ id: purchaseOrderId, status })
        .mockResolvedValueOnce(order);
    };

    it('rejects an unknown purchase order with 404 E121', async () => {
      findPurchaseOrder.mockResolvedValue(undefined);

      expect(
        await errorOf(service.confirmPurchaseOrder(purchaseOrderId, userId)),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E121 });
    });

    it.each([PurchaseOrderStatus.ORDERED, PurchaseOrderStatus.CANCELLED])(
      'rejects confirming a %s order with 409 E122',
      async (status) => {
        findPurchaseOrder.mockResolvedValue({ id: purchaseOrderId, status });

        expect(
          await errorOf(service.confirmPurchaseOrder(purchaseOrderId, userId)),
        ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E122 });
        expect(mockDb.update).not.toHaveBeenCalled();
      },
    );

    it('rejects an order with no expected date with 400 E134', async () => {
      stubReads(PurchaseOrderStatus.PENDING_CONFIRMATION, {
        ...readyOrder,
        expectedDate: null,
      });

      expect(
        await errorOf(service.confirmPurchaseOrder(purchaseOrderId, userId)),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E134 });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('asks for the expected date before the payment term', async () => {
      stubReads(PurchaseOrderStatus.PENDING_CONFIRMATION, {
        expectedDate: null,
        paymentTerm: null,
      });

      expect(
        await errorOf(service.confirmPurchaseOrder(purchaseOrderId, userId)),
      ).toMatchObject({ errorCode: ErrorCode.E134 });
    });

    it('rejects an order with no payment term with 400 E156', async () => {
      stubReads(PurchaseOrderStatus.PENDING_CONFIRMATION, {
        ...readyOrder,
        paymentTerm: null,
      });

      expect(
        await errorOf(service.confirmPurchaseOrder(purchaseOrderId, userId)),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E156 });
      expect(findPurchaseOrderItems).not.toHaveBeenCalled();
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('rejects an order with a line that has no unit price with 400 E135', async () => {
      stubReads(PurchaseOrderStatus.PENDING_CONFIRMATION, readyOrder);
      findPurchaseOrderItems.mockResolvedValue([
        { unitPrice: 1000 },
        { unitPrice: null },
      ]);

      expect(
        await errorOf(service.confirmPurchaseOrder(purchaseOrderId, userId)),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E135 });
      expect(mockDb.update).not.toHaveBeenCalled();
    });

    it('accepts a free line with a unit price of 0', async () => {
      stubReads(PurchaseOrderStatus.PENDING_CONFIRMATION, readyOrder);
      findPurchaseOrderItems.mockResolvedValue([{ unitPrice: 0 }]);

      await service.confirmPurchaseOrder(purchaseOrderId, userId);

      expect(updatedValues).toHaveBeenCalledTimes(1);
    });

    it('marks the order ORDERED with the confirming user and the time', async () => {
      stubReads(PurchaseOrderStatus.PENDING_CONFIRMATION, readyOrder);
      findPurchaseOrderItems.mockResolvedValue([{ unitPrice: 1000 }]);

      await service.confirmPurchaseOrder(purchaseOrderId, userId);

      const [values] = updatedValues.mock.calls[0] as [Record<string, unknown>];
      expect(values).toMatchObject({
        status: PurchaseOrderStatus.ORDERED,
        orderedBy: userId,
        orderedAt: expect.any(Date) as Date,
      });
      expect(values.assignedUserId).toBeDefined();
    });
  });
});
