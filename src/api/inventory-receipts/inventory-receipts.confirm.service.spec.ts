import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  InventoryDocumentStatus,
  inventoryReceipts,
  InventoryReceiptType,
  PurchaseOrderStatus,
  ReceiptStockKind,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { IqcService } from '../iqc/iqc.service.js';
import { PaymentRequestsService } from '../payment-requests/payment-requests.service.js';
import { getReceivedQuantityByPurchaseOrderItemId } from '../purchase-orders/purchase-order-received-quantity.query.js';
import { getPurchaseOrderIdsByReceiptIds } from './inventory-receipts.query.js';
import { InventoryReceiptsService } from './inventory-receipts.service.js';

vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));
vi.mock('../files/files.service.js', () => ({ FilesService: class {} }));
vi.mock('../inventory/inventory-posting.service.js', () => ({
  InventoryPostingService: class {},
}));
vi.mock('../iqc/iqc.service.js', () => ({ IqcService: class {} }));
vi.mock('../payment-requests/payment-requests.service.js', () => ({
  PaymentRequestsService: class {},
}));
vi.mock('./inventory-receipts.query.js', async () => ({
  ...(await vi.importActual<object>('./inventory-receipts.query.js')),
  getPurchaseOrderIdsByReceiptIds: vi.fn(),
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

const receiptId = 'receipt-id';
const userId = 'user-id';
const supplierId = 'supplier-id';
const purchaseOrderLineId = 'po-line-id';
const now = new Date('2026-11-30T05:00:00Z');

const receiptRow = (overrides: Record<string, unknown> = {}) => ({
  id: receiptId,
  status: InventoryDocumentStatus.DRAFT,
  receiptType: InventoryReceiptType.PURCHASE,
  requiresIqc: false,
  supplierId,
  partnerId: null,
  productionJobId: null,
  reason: null,
  ...overrides,
});
const receiptLine = (overrides: Record<string, unknown> = {}) => ({
  id: 'line-1',
  itemId: 'item-1',
  quantity: 5,
  note: null,
  purchaseOrderItemId: null,
  ...overrides,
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

describe('InventoryReceiptsService confirm', () => {
  let service: InventoryReceiptsService;
  let mockDb: { transaction: Mock };
  let tx: {
    select: Mock;
    update: Mock;
    query: Record<string, Record<string, Mock>>;
  };
  let setValues: Mock;
  let createInspectionsFromReceipt: Mock;
  let readOrder: string[];
  const purchaseOrderIdsByReceiptId = vi.mocked(
    getPurchaseOrderIdsByReceiptIds,
  );
  const receivedByLine = vi.mocked(getReceivedQuantityByPurchaseOrderItemId);

  const queueTxSelects = (...selectResults: unknown[]) => {
    const queue = [...selectResults];
    tx.select.mockReset();
    tx.select.mockImplementation((fields?: object): unknown => {
      if (Object.keys(fields ?? {}).join() === 'id') {
        readOrder.push('lock purchase orders');
        return chainable([]);
      }
      readOrder.push(fields ? 'read' : 'lock receipt');
      return chainable(queue.shift() ?? []);
    });
  };
  const confirm = (stockKind = ReceiptStockKind.MATERIAL) =>
    service.confirmInventoryReceipt(receiptId, userId, stockKind);
  const arrange = (
    receipt: Record<string, unknown>,
    lines = [receiptLine()],
    ...selectResultsAfterLock: unknown[]
  ) => {
    queueTxSelects([receipt], ...selectResultsAfterLock);
    tx.query.inventoryReceiptItems.findMany.mockResolvedValue(lines);
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    readOrder = [];
    vi.useFakeTimers({
      now,
      toFake: ['Date'],
    });
    setValues = vi.fn((): unknown => chainable(undefined));
    createInspectionsFromReceipt = vi.fn().mockResolvedValue(undefined);
    tx = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
      query: {
        inventoryReceiptItems: { findMany: vi.fn() },
        purchaseOrderItems: { findMany: vi.fn().mockResolvedValue([]) },
      },
    };
    mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    purchaseOrderIdsByReceiptId.mockResolvedValue(new Map());
    receivedByLine.mockResolvedValue(new Map());
    arrange(receiptRow());

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryReceiptsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: {} },
        { provide: InventoryPostingService, useValue: {} },
        {
          provide: IqcService,
          useValue: { createInspectionsFromReceipt },
        },
        { provide: PaymentRequestsService, useValue: {} },
        { provide: PdfRendererService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(InventoryReceiptsService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('status checks', () => {
    it('rejects an unknown receipt, or one of the other stock kind, with 404 E096', async () => {
      queueTxSelects([]);

      expect(await errorOf(confirm())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E096,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it.each([
      InventoryDocumentStatus.PENDING_RECEIPT,
      InventoryDocumentStatus.PENDING_IQC,
      InventoryDocumentStatus.IQC_COMPLETED,
      InventoryDocumentStatus.POSTED,
      InventoryDocumentStatus.CANCELLED,
    ])(
      'rejects confirming a %s receipt with 409 E098 and writes nothing',
      async (status) => {
        arrange(receiptRow({ status, requiresIqc: true }));

        expect(await errorOf(confirm())).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E098,
        });
        expect(tx.update).not.toHaveBeenCalled();
        expect(createInspectionsFromReceipt).not.toHaveBeenCalled();
      },
    );

    it('rejects a receipt with no lines with 400 E151', async () => {
      arrange(receiptRow(), []);

      expect(await errorOf(confirm())).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E151,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });
  });

  describe('receipt without IQC', () => {
    it('moves a DRAFT receipt to PENDING_RECEIPT and stamps the confirmer', async () => {
      await confirm();

      expect(tx.update).toHaveBeenCalledWith(inventoryReceipts);
      expect(setValues).toHaveBeenCalledWith({
        status: InventoryDocumentStatus.PENDING_RECEIPT,
        confirmedBy: userId,
        confirmedAt: now,
      });
      expect(createInspectionsFromReceipt).not.toHaveBeenCalled();
    });

    it('works for a finished-goods receipt too', async () => {
      await confirm(ReceiptStockKind.FINISHED_GOODS);

      expect(setValues).toHaveBeenCalledWith(
        expect.objectContaining({
          status: InventoryDocumentStatus.PENDING_RECEIPT,
        }),
      );
    });
  });

  describe('purchase orders of the lines', () => {
    const withPurchaseOrders = (...purchaseOrderIds: string[]) =>
      purchaseOrderIdsByReceiptId.mockResolvedValue(
        new Map([[receiptId, purchaseOrderIds]]),
      );

    it('looks the orders up by the receipt id inside the transaction', async () => {
      await confirm();

      expect(purchaseOrderIdsByReceiptId).toHaveBeenCalledWith(tx, [receiptId]);
    });

    it('locks the orders before the receipt so two receipts cannot fill one line together', async () => {
      withPurchaseOrders('po-1');
      arrange(
        receiptRow(),
        [receiptLine()],
        [{ status: PurchaseOrderStatus.ORDERED }],
      );

      await confirm();

      expect(readOrder.slice(0, 2)).toEqual([
        'lock purchase orders',
        'lock receipt',
      ]);
    });

    it('rejects an order that disappeared with 404 E121', async () => {
      withPurchaseOrders('po-1', 'po-2');
      arrange(
        receiptRow(),
        [receiptLine()],
        [{ status: PurchaseOrderStatus.ORDERED }],
      );

      expect(await errorOf(confirm())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E121,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it.each([
      PurchaseOrderStatus.CANCELLED,
      PurchaseOrderStatus.PENDING_CONFIRMATION,
    ])(
      'rejects a %s order cancelled after the draft was saved with 400 E145',
      async (status) => {
        withPurchaseOrders('po-1');
        arrange(receiptRow(), [receiptLine()], [{ status }]);

        expect(await errorOf(confirm())).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E145,
        });
        expect(tx.update).not.toHaveBeenCalled();
      },
    );

    it('accepts ORDERED orders', async () => {
      withPurchaseOrders('po-1');
      arrange(
        receiptRow(),
        [receiptLine()],
        [{ status: PurchaseOrderStatus.ORDERED }],
      );

      await confirm();

      expect(setValues).toHaveBeenCalledTimes(1);
    });
  });

  describe('quantity against the purchase order line', () => {
    const poLine = (quantity: number) =>
      receiptLine({ quantity, purchaseOrderItemId: purchaseOrderLineId });

    beforeEach(() => {
      tx.query.purchaseOrderItems.findMany.mockResolvedValue([
        { id: purchaseOrderLineId, quantity: 10 },
      ]);
    });

    it('rejects when the confirmed receipts plus this one exceed the ordered quantity with 400 E154', async () => {
      receivedByLine.mockResolvedValue(new Map([[purchaseOrderLineId, 6]]));
      arrange(receiptRow(), [poLine(5)]);

      expect(await errorOf(confirm())).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E154,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('accepts receiving exactly what is left', async () => {
      receivedByLine.mockResolvedValue(new Map([[purchaseOrderLineId, 6]]));
      arrange(receiptRow(), [poLine(4)]);

      await confirm();

      expect(setValues).toHaveBeenCalledTimes(1);
    });
  });

  describe('receipt with IQC', () => {
    const iqcReceipt = (overrides: Record<string, unknown> = {}) =>
      receiptRow({ requiresIqc: true, ...overrides });

    it('creates one inspection request for the lines and moves the receipt to PENDING_IQC', async () => {
      arrange(iqcReceipt({ reason: 'Hàng mẫu' }), [
        receiptLine({ id: 'line-1', itemId: 'item-1', quantity: 5, note: 'a' }),
        receiptLine({ id: 'line-2', itemId: 'item-2', quantity: 3 }),
      ]);

      await confirm();

      expect(createInspectionsFromReceipt).toHaveBeenCalledWith(tx, {
        inventoryReceiptId: receiptId,
        supplierId,
        partnerId: null,
        reason: 'Hàng mẫu',
        inspectionDate: now,
        lines: [
          {
            inventoryReceiptItemId: 'line-1',
            purchaseOrderId: null,
            itemId: 'item-1',
            quantity: 5,
            note: 'a',
          },
          {
            inventoryReceiptItemId: 'line-2',
            purchaseOrderId: null,
            itemId: 'item-2',
            quantity: 3,
            note: null,
          },
        ],
        userId,
      });
      expect(setValues).toHaveBeenCalledWith({
        status: InventoryDocumentStatus.PENDING_IQC,
        confirmedBy: userId,
        confirmedAt: now,
      });
    });

    it('gives each inspection the purchase order of its own receipt line', async () => {
      purchaseOrderIdsByReceiptId.mockResolvedValue(
        new Map([[receiptId, ['po-1', 'po-2']]]),
      );
      tx.query.purchaseOrderItems.findMany.mockResolvedValue([
        { id: 'po-line-1', quantity: 10 },
        { id: 'po-line-2', quantity: 10 },
      ]);
      arrange(
        iqcReceipt(),
        [
          receiptLine({ id: 'line-1', purchaseOrderItemId: 'po-line-1' }),
          receiptLine({ id: 'line-2', purchaseOrderItemId: 'po-line-2' }),
          receiptLine({ id: 'line-3' }),
        ],
        [
          { status: PurchaseOrderStatus.ORDERED },
          { status: PurchaseOrderStatus.ORDERED },
        ],
        [
          { receiptItemId: 'line-1', purchaseOrderId: 'po-1' },
          { receiptItemId: 'line-2', purchaseOrderId: 'po-2' },
        ],
      );

      await confirm();

      const [, params] = createInspectionsFromReceipt.mock
        .calls[0] as unknown[];
      expect(
        (params as { lines: { purchaseOrderId: string | null }[] }).lines.map(
          (line) => line.purchaseOrderId,
        ),
      ).toEqual(['po-1', 'po-2', null]);
    });

    it('uses the partner of a RETURN receipt as the source', async () => {
      arrange(
        iqcReceipt({
          receiptType: InventoryReceiptType.RETURN,
          supplierId: null,
          partnerId: 'partner-id',
        }),
      );

      await confirm();

      expect(createInspectionsFromReceipt).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          supplierId: null,
          partnerId: 'partner-id',
        }),
      );
    });

    it('uses the supplier of the purchase order when the receipt has no partner', async () => {
      purchaseOrderIdsByReceiptId.mockResolvedValue(
        new Map([[receiptId, ['po-1']]]),
      );
      arrange(
        iqcReceipt({ supplierId: null }),
        [receiptLine()],
        [{ status: PurchaseOrderStatus.ORDERED }],
        [{ supplierId: 'po-supplier-id' }],
      );

      await confirm();

      expect(createInspectionsFromReceipt).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          supplierId: 'po-supplier-id',
          partnerId: null,
        }),
      );
    });

    it('sends no source for an OTHER receipt, even if the row still has a supplier', async () => {
      arrange(
        iqcReceipt({
          receiptType: InventoryReceiptType.OTHER,
          supplierId: 'stale-supplier-id',
          reason: 'Kiểm kê thừa',
        }),
      );

      await confirm();

      expect(createInspectionsFromReceipt).toHaveBeenCalledWith(
        tx,
        expect.objectContaining({ supplierId: null, partnerId: null }),
      );
    });

    it('rejects a receipt whose source cannot be found with 400 E152, creating nothing', async () => {
      arrange(iqcReceipt({ supplierId: null }));

      expect(await errorOf(confirm())).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E152,
      });
      expect(createInspectionsFromReceipt).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rejects when the purchase order has no supplier either with 400 E152', async () => {
      purchaseOrderIdsByReceiptId.mockResolvedValue(
        new Map([[receiptId, ['po-1']]]),
      );
      arrange(
        iqcReceipt({ supplierId: null }),
        [receiptLine()],
        [{ status: PurchaseOrderStatus.ORDERED }],
        [],
      );

      expect(await errorOf(confirm())).toMatchObject({
        errorCode: ErrorCode.E152,
      });
    });
  });
});
