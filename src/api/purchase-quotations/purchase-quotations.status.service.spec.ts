import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  Currency,
  PurchaseQuotationStatus,
  purchaseQuotationItemSuppliers,
  purchaseQuotations,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service.js';
import type { PendingPurchaseOrder } from '../purchase-orders/types/pending-order.type.js';
import { PurchaseQuotationsService } from './purchase-quotations.service.js';

// `PurchaseOrdersService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../purchase-orders/purchase-orders.service.js', () => ({
  PurchaseOrdersService: class {},
}));

const quotationId = 'quotation-id';
const userId = 'user-id';

type QuotationLineFixture = {
  allocations: { purchaseRequestItemId: string; quantity: number }[];
  suppliers: {
    id: string;
    supplierId: string;
    unitPrice: number | null;
    quotationUnit: string | null;
    quotationQuantity: number | null;
  }[];
};

const supplierRow = (
  id: string,
  supplierId: string,
  overrides: Partial<QuotationLineFixture['suppliers'][number]> = {},
) => ({
  id,
  supplierId,
  unitPrice: 1000,
  currency: Currency.VND,
  quotationUnit: null,
  quotationQuantity: null,
  ...overrides,
});

describe('PurchaseQuotationsService status transitions', () => {
  let service: PurchaseQuotationsService;
  let purchaseOrdersService: {
    createPendingOrdersFromQuotation: Mock;
    hasOrderedOrdersForQuotation: Mock;
    deletePendingOrdersByQuotation: Mock;
  };
  let updatedValues: Mock;
  let tx: { update: Mock };
  let mockDb: {
    select: Mock;
    update: Mock;
    transaction: Mock;
    query: { purchaseQuotations: { findFirst: Mock } };
  };

  const foundQuotation = (status: PurchaseQuotationStatus | undefined) =>
    mockDb.query.purchaseQuotations.findFirst.mockResolvedValue(
      status ? { id: quotationId, status } : undefined,
    );
  // `ensureRequestItemsPurchasable` đọc đầu tiên: có dòng trả về nghĩa là dòng ĐXMH đã bị đánh dấu không mua.
  const queuePurchasableCheck = (cancelledLine = false) =>
    mockDb.select.mockReturnValueOnce(
      chainable(cancelledLine ? [{ id: 'request-item-cancelled' }] : []),
    );
  const queueItemQuoteCounts = (
    ...counts: { supplierCount: number; pricedSupplierCount: number }[]
  ) => mockDb.select.mockReturnValueOnce(chainable(counts));
  // Ba lần đọc của `approveQuotation` theo thứ tự: dòng vật tư, phân bổ, dòng NCC.
  const queueApprovalReads = (lines: Record<string, QuotationLineFixture>) => {
    const quotationItemIds = Object.keys(lines);
    mockDb.select
      .mockReturnValueOnce(
        chainable(
          quotationItemIds.map((quotationItemId) => ({ id: quotationItemId })),
        ),
      )
      .mockReturnValueOnce(
        chainable(
          quotationItemIds.flatMap((quotationItemId) =>
            lines[quotationItemId].allocations.map((allocation) => ({
              quotationItemId,
              quantityAdjustmentReason: null,
              ...allocation,
            })),
          ),
        ),
      )
      .mockReturnValueOnce(
        chainable(
          quotationItemIds.flatMap((quotationItemId) =>
            lines[quotationItemId].suppliers.map((supplier) => ({
              quotationItemId,
              leadTimeDays: 5,
              ...supplier,
            })),
          ),
        ),
      );
  };
  const twoLines = (): Record<string, QuotationLineFixture> => ({
    'quotation-item-1': {
      allocations: [
        { purchaseRequestItemId: 'request-item-1', quantity: 6 },
        { purchaseRequestItemId: 'request-item-2', quantity: 4 },
      ],
      suppliers: [
        supplierRow('item-supplier-1', 'supplier-1', {
          quotationUnit: 'Thùng',
          quotationQuantity: 1,
        }),
        supplierRow('item-supplier-2', 'supplier-2', { unitPrice: 900 }),
      ],
    },
    'quotation-item-2': {
      allocations: [{ purchaseRequestItemId: 'request-item-3', quantity: 2 }],
      suppliers: [
        supplierRow('item-supplier-3', 'supplier-1'),
        supplierRow('item-supplier-4', 'supplier-2'),
      ],
    },
  });
  const winners = (...itemSupplierIds: [string, string][]) => ({
    selectedSuppliers: itemSupplierIds.map(
      ([quotationItemId, quotationItemSupplierId]) => ({
        quotationItemId,
        quotationItemSupplierId,
      }),
    ),
  });
  const pendingOrderInput = () =>
    (
      purchaseOrdersService.createPendingOrdersFromQuotation.mock
        .calls[0] as unknown[]
    )[1] as {
      quotationId: string;
      createdBy: string;
      exchangeRate: number | null;
      pendingOrders: PendingPurchaseOrder[];
    };
  const linesBySupplier = () =>
    new Map(
      pendingOrderInput().pendingOrders.map((pendingOrder) => [
        pendingOrder.supplierId,
        pendingOrder.lines,
      ]),
    );
  const valuesSetOn = (table: unknown) =>
    tx.update.mock.calls.flatMap((call: unknown[], position) =>
      call[0] === table
        ? [(updatedValues.mock.calls[position] as unknown[])[0]]
        : [],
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
  const noWrites = () => {
    expect(mockDb.update).not.toHaveBeenCalled();
    expect(mockDb.transaction).not.toHaveBeenCalled();
    expect(
      purchaseOrdersService.createPendingOrdersFromQuotation,
    ).not.toHaveBeenCalled();
    expect(
      purchaseOrdersService.deletePendingOrdersByQuotation,
    ).not.toHaveBeenCalled();
  };

  beforeEach(async () => {
    updatedValues = chainableMock([{ id: quotationId }]);
    tx = { update: vi.fn(() => ({ set: updatedValues })) };
    mockDb = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: updatedValues })),
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
      query: { purchaseQuotations: { findFirst: vi.fn() } },
    };
    purchaseOrdersService = {
      createPendingOrdersFromQuotation: vi.fn(),
      hasOrderedOrdersForQuotation: vi.fn().mockResolvedValue(false),
      deletePendingOrdersByQuotation: vi.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseQuotationsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PurchaseOrdersService, useValue: purchaseOrdersService },
        { provide: FilesService, useValue: { linkFiles: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(PurchaseQuotationsService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('sendQuotation', () => {
    it('answers 404 E117 when the quotation does not exist', async () => {
      foundQuotation(undefined);

      expect(await errorOf(service.sendQuotation(quotationId, userId))).toEqual(
        {
          status: HttpStatus.NOT_FOUND,
          errorCode: ErrorCode.E117,
        },
      );
      noWrites();
    });

    it.each([
      PurchaseQuotationStatus.PENDING_APPROVAL,
      PurchaseQuotationStatus.APPROVED,
      PurchaseQuotationStatus.CANCELLED,
    ])('answers 409 E118 for a %s quotation', async (status) => {
      foundQuotation(status);

      expect(await errorOf(service.sendQuotation(quotationId, userId))).toEqual(
        {
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E118,
        },
      );
      expect(mockDb.select).not.toHaveBeenCalled();
      noWrites();
    });

    it('answers 409 E125 when a request line was marked as not to buy', async () => {
      foundQuotation(PurchaseQuotationStatus.DRAFT);
      queuePurchasableCheck(true);

      expect(await errorOf(service.sendQuotation(quotationId, userId))).toEqual(
        {
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E125,
        },
      );
      noWrites();
    });

    it('answers 400 E131 when the quotation has no item', async () => {
      foundQuotation(PurchaseQuotationStatus.DRAFT);
      queuePurchasableCheck();
      queueItemQuoteCounts();

      expect(await errorOf(service.sendQuotation(quotationId, userId))).toEqual(
        {
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E131,
        },
      );
      noWrites();
    });

    it('answers 400 E130 when an item has no supplier, even after a priced item', async () => {
      foundQuotation(PurchaseQuotationStatus.DRAFT);
      queuePurchasableCheck();
      queueItemQuoteCounts(
        { supplierCount: 1, pricedSupplierCount: 1 },
        { supplierCount: 0, pricedSupplierCount: 0 },
      );

      expect(await errorOf(service.sendQuotation(quotationId, userId))).toEqual(
        {
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E130,
        },
      );
      noWrites();
    });

    it('answers 400 E120 when a supplier of an item has no unit price', async () => {
      foundQuotation(PurchaseQuotationStatus.DRAFT);
      queuePurchasableCheck();
      queueItemQuoteCounts({ supplierCount: 2, pricedSupplierCount: 1 });

      expect(await errorOf(service.sendQuotation(quotationId, userId))).toEqual(
        {
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E120,
        },
      );
      noWrites();
    });

    it.each([PurchaseQuotationStatus.DRAFT, PurchaseQuotationStatus.REJECTED])(
      'moves a %s quotation to PENDING_APPROVAL and clears the rejection',
      async (status) => {
        foundQuotation(status);
        queuePurchasableCheck();
        queueItemQuoteCounts({ supplierCount: 2, pricedSupplierCount: 2 });

        await service.sendQuotation(quotationId, userId);

        expect(mockDb.update).toHaveBeenCalledWith(purchaseQuotations);
        expect(updatedValues).toHaveBeenCalledWith({
          status: PurchaseQuotationStatus.PENDING_APPROVAL,
          sentBy: userId,
          sentAt: expect.any(Date) as Date,
          cancelledBy: null,
          cancelledAt: null,
          cancellationReason: null,
        });
      },
    );

    it('answers 409 E118 when the status changed between the check and the update', async () => {
      foundQuotation(PurchaseQuotationStatus.DRAFT);
      queuePurchasableCheck();
      queueItemQuoteCounts({ supplierCount: 1, pricedSupplierCount: 1 });
      updatedValues.mockReturnValue(chainable([]));

      expect(await errorOf(service.sendQuotation(quotationId, userId))).toEqual(
        {
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E118,
        },
      );
    });
  });

  describe('approveQuotation', () => {
    it('answers 404 E117 when the quotation does not exist', async () => {
      foundQuotation(undefined);

      expect(
        await errorOf(service.approveQuotation(quotationId, winners(), userId)),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E117 });
      noWrites();
    });

    it.each([
      PurchaseQuotationStatus.DRAFT,
      PurchaseQuotationStatus.REJECTED,
      PurchaseQuotationStatus.APPROVED,
      PurchaseQuotationStatus.CANCELLED,
    ])('answers 409 E118 for a %s quotation', async (status) => {
      foundQuotation(status);

      expect(
        await errorOf(service.approveQuotation(quotationId, winners(), userId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E118 });
      expect(mockDb.select).not.toHaveBeenCalled();
      noWrites();
    });

    it('answers 409 E125 when a request line was marked as not to buy since the send', async () => {
      foundQuotation(PurchaseQuotationStatus.PENDING_APPROVAL);
      queuePurchasableCheck(true);

      expect(
        await errorOf(service.approveQuotation(quotationId, winners(), userId)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E125 });
      noWrites();
    });

    it.each([
      ['misses an item', winners(['quotation-item-1', 'item-supplier-1'])],
      [
        'names the same item twice',
        winners(
          ['quotation-item-1', 'item-supplier-1'],
          ['quotation-item-1', 'item-supplier-2'],
        ),
      ],
      [
        'picks a supplier row of another item',
        winners(
          ['quotation-item-1', 'item-supplier-3'],
          ['quotation-item-2', 'item-supplier-3'],
        ),
      ],
      [
        'picks a supplier row that does not exist',
        winners(
          ['quotation-item-1', 'item-supplier-1'],
          ['quotation-item-2', 'no-such-row'],
        ),
      ],
      [
        'names an item outside the quotation',
        winners(
          ['quotation-item-1', 'item-supplier-1'],
          ['quotation-item-other', 'item-supplier-3'],
        ),
      ],
      ['selects nothing', winners()],
    ])(
      'answers 409 E132 when the selection %s, writing nothing',
      async (_, selection) => {
        foundQuotation(PurchaseQuotationStatus.PENDING_APPROVAL);
        queuePurchasableCheck();
        queueApprovalReads(twoLines());

        expect(
          await errorOf(
            service.approveQuotation(quotationId, selection, userId),
          ),
        ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E132 });
        noWrites();
      },
    );

    it('marks the winners, approves the quotation and hands one line per allocation to the order service', async () => {
      foundQuotation(PurchaseQuotationStatus.PENDING_APPROVAL);
      queuePurchasableCheck();
      queueApprovalReads(twoLines());

      await service.approveQuotation(
        quotationId,
        winners(
          ['quotation-item-1', 'item-supplier-1'],
          ['quotation-item-2', 'item-supplier-3'],
        ),
        userId,
      );

      expect(tx.update).toHaveBeenNthCalledWith(1, purchaseQuotations);
      expect(tx.update).toHaveBeenNthCalledWith(
        2,
        purchaseQuotationItemSuppliers,
      );
      expect(valuesSetOn(purchaseQuotationItemSuppliers)).toEqual([
        { selectedBy: userId, selectedAt: expect.any(Date) as Date },
      ]);
      expect(valuesSetOn(purchaseQuotations)).toEqual([
        {
          status: PurchaseQuotationStatus.APPROVED,
          approvedBy: userId,
          approvedAt: expect.any(Date) as Date,
        },
      ]);
      const input = pendingOrderInput();
      expect(input.quotationId).toBe(quotationId);
      expect(input.createdBy).toBe(userId);
      expect(
        purchaseOrdersService.createPendingOrdersFromQuotation,
      ).toHaveBeenCalledWith(tx, expect.anything());
      // Cả hai vật tư thắng ở NCC 1 nên chỉ sinh một đơn mua gồm 3 dòng, mỗi dòng một phân bổ.
      expect([...linesBySupplier().keys()]).toEqual(['supplier-1']);
      expect(linesBySupplier().get('supplier-1')).toEqual([
        expect.objectContaining({
          purchaseRequestItemId: 'request-item-1',
          quotationItemSupplierId: 'item-supplier-1',
          quantity: 6,
          unitPrice: 1000,
          quotationUnit: 'Thùng',
          quotationQuantity: 0.6,
          leadTimeDays: 5,
        }),
        expect.objectContaining({
          purchaseRequestItemId: 'request-item-2',
          quantity: 4,
          quotationQuantity: 0.4,
        }),
        expect.objectContaining({
          purchaseRequestItemId: 'request-item-3',
          quotationItemSupplierId: 'item-supplier-3',
          quantity: 2,
          quotationUnit: null,
          quotationQuantity: null,
        }),
      ]);
    });

    it('answers 409 E118 and creates no order when another approval won the race', async () => {
      foundQuotation(PurchaseQuotationStatus.PENDING_APPROVAL);
      queuePurchasableCheck();
      queueApprovalReads(twoLines());
      updatedValues.mockReturnValue(chainable([]));

      expect(
        await errorOf(
          service.approveQuotation(
            quotationId,
            winners(
              ['quotation-item-1', 'item-supplier-1'],
              ['quotation-item-2', 'item-supplier-3'],
            ),
            userId,
          ),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E118 });
      expect(tx.update).toHaveBeenCalledTimes(1);
      expect(tx.update).toHaveBeenCalledWith(purchaseQuotations);
      expect(
        purchaseOrdersService.createPendingOrdersFromQuotation,
      ).not.toHaveBeenCalled();
    });

    it('splits the lines over one order per winning supplier at that supplier price', async () => {
      foundQuotation(PurchaseQuotationStatus.PENDING_APPROVAL);
      queuePurchasableCheck();
      queueApprovalReads(twoLines());

      await service.approveQuotation(
        quotationId,
        winners(
          ['quotation-item-1', 'item-supplier-2'],
          ['quotation-item-2', 'item-supplier-3'],
        ),
        userId,
      );

      const linesBySupplierId = linesBySupplier();
      expect([...linesBySupplierId.keys()].sort()).toEqual([
        'supplier-1',
        'supplier-2',
      ]);
      expect(
        linesBySupplierId
          .get('supplier-2')
          ?.map((line) => [line.purchaseRequestItemId, line.unitPrice]),
      ).toEqual([
        ['request-item-1', 900],
        ['request-item-2', 900],
      ]);
      expect(
        linesBySupplierId
          .get('supplier-1')
          ?.map((line) => [line.purchaseRequestItemId, line.unitPrice]),
      ).toEqual([['request-item-3', 1000]]);
    });

    it('gives the rounding remainder of the quoted quantity to the last allocation', async () => {
      foundQuotation(PurchaseQuotationStatus.PENDING_APPROVAL);
      queuePurchasableCheck();
      queueApprovalReads({
        'quotation-item-1': {
          allocations: [
            { purchaseRequestItemId: 'request-item-1', quantity: 1 },
            { purchaseRequestItemId: 'request-item-2', quantity: 1 },
            { purchaseRequestItemId: 'request-item-3', quantity: 1 },
          ],
          suppliers: [
            supplierRow('item-supplier-1', 'supplier-1', {
              quotationUnit: 'Kg',
              quotationQuantity: 1,
            }),
          ],
        },
      });

      await service.approveQuotation(
        quotationId,
        winners(['quotation-item-1', 'item-supplier-1']),
        userId,
      );

      const quotedQuantities = linesBySupplier()
        .get('supplier-1')
        ?.map((line) => line.quotationQuantity);
      expect(quotedQuantities).toEqual([0.3333, 0.3333, 0.3334]);
    });
  });

  describe('rejectQuotation', () => {
    it('answers 404 E117 when the quotation does not exist', async () => {
      foundQuotation(undefined);

      expect(
        await errorOf(
          service.rejectQuotation(quotationId, { reason: 'Giá cao' }, userId),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E117 });
      noWrites();
    });

    it.each([
      PurchaseQuotationStatus.DRAFT,
      PurchaseQuotationStatus.REJECTED,
      PurchaseQuotationStatus.APPROVED,
      PurchaseQuotationStatus.CANCELLED,
    ])('answers 409 E118 for a %s quotation', async (status) => {
      foundQuotation(status);

      expect(
        await errorOf(
          service.rejectQuotation(quotationId, { reason: 'Giá cao' }, userId),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E118 });
      noWrites();
    });

    it('moves a PENDING_APPROVAL quotation to REJECTED and keeps the reason', async () => {
      foundQuotation(PurchaseQuotationStatus.PENDING_APPROVAL);

      await service.rejectQuotation(quotationId, { reason: 'Giá cao' }, userId);

      expect(mockDb.update).toHaveBeenCalledWith(purchaseQuotations);
      expect(updatedValues).toHaveBeenCalledWith({
        status: PurchaseQuotationStatus.REJECTED,
        cancelledBy: userId,
        cancelledAt: expect.any(Date) as Date,
        cancellationReason: 'Giá cao',
      });
    });
  });

  describe('cancelQuotation', () => {
    it('answers 404 E117 when the quotation does not exist', async () => {
      foundQuotation(undefined);

      expect(
        await errorOf(
          service.cancelQuotation(quotationId, { reason: 'Đổi NCC' }, userId),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E117 });
      noWrites();
    });

    it.each([
      PurchaseQuotationStatus.DRAFT,
      PurchaseQuotationStatus.PENDING_APPROVAL,
      PurchaseQuotationStatus.REJECTED,
      PurchaseQuotationStatus.CANCELLED,
    ])(
      'answers 409 E118 for a %s quotation before asking about orders',
      async (status) => {
        foundQuotation(status);

        expect(
          await errorOf(
            service.cancelQuotation(quotationId, { reason: 'Đổi NCC' }, userId),
          ),
        ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E118 });
        expect(
          purchaseOrdersService.hasOrderedOrdersForQuotation,
        ).not.toHaveBeenCalled();
        noWrites();
      },
    );

    it('answers 409 E133 and removes nothing when an order was already placed', async () => {
      foundQuotation(PurchaseQuotationStatus.APPROVED);
      purchaseOrdersService.hasOrderedOrdersForQuotation.mockResolvedValue(
        true,
      );

      expect(
        await errorOf(
          service.cancelQuotation(quotationId, { reason: 'Đổi NCC' }, userId),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E133 });
      noWrites();
    });

    it('deletes the pending orders then cancels the quotation in one transaction', async () => {
      foundQuotation(PurchaseQuotationStatus.APPROVED);

      await service.cancelQuotation(quotationId, { reason: 'Đổi NCC' }, userId);

      expect(
        purchaseOrdersService.hasOrderedOrdersForQuotation,
      ).toHaveBeenCalledWith(quotationId);
      expect(
        purchaseOrdersService.deletePendingOrdersByQuotation,
      ).toHaveBeenCalledWith(tx, quotationId);
      expect(valuesSetOn(purchaseQuotations)).toEqual([
        {
          status: PurchaseQuotationStatus.CANCELLED,
          cancelledBy: userId,
          cancelledAt: expect.any(Date) as Date,
          cancellationReason: 'Đổi NCC',
        },
      ]);
      expect(
        purchaseOrdersService.deletePendingOrdersByQuotation.mock
          .invocationCallOrder[0],
      ).toBeLessThan(tx.update.mock.invocationCallOrder[0]);
    });
  });
});
