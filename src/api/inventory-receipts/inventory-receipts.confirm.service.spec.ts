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
import {
  getJobFinalOperation,
  getJobQcCoverage,
  getReceivableOqcQuantitiesByJobId,
} from '../oqc/oqc.query.js';
import { getReceiptShortageQtyByJobId } from '../ncrs/ncrs.query.js';
import { PaymentRequestsService } from '../payment-requests/payment-requests.service.js';
import { getReceivedQuantityByPurchaseOrderItemId } from '../purchase-orders/purchase-orders.query.js';
import { getPurchaseOrderIdsByReceiptIds } from './inventory-receipts.query.js';
import { InventoryReceiptsService } from './inventory-receipts.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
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
vi.mock('../purchase-orders/purchase-orders.query.js', async () => ({
  ...(await vi.importActual<object>(
    '../purchase-orders/purchase-orders.query.js',
  )),
  getReceivedQuantityByPurchaseOrderItemId: vi.fn(),
}));
vi.mock('../oqc/oqc.query.js', () => ({
  getJobQcCoverage: vi.fn(),
  getJobFinalOperation: vi.fn(),
  getReceivableOqcQuantitiesByJobId: vi.fn(),
}));
vi.mock('../ncrs/ncrs.query.js', () => ({
  getReceiptShortageQtyByJobId: vi.fn(),
  getNcrTransferredQtyByJobId: vi.fn(),
}));

const receiptId = 'receipt-id';
const userId = 'user-id';
const supplierId = 'supplier-id';
const jobId = 'job-id';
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
  const purchaseOrderIdsByReceiptId = vi.mocked(
    getPurchaseOrderIdsByReceiptIds,
  );
  const receivedByLine = vi.mocked(getReceivedQuantityByPurchaseOrderItemId);
  const qcCoverage = vi.mocked(getJobQcCoverage);
  const finalOperation = vi.mocked(getJobFinalOperation);
  const passedOqcQuantity = vi.mocked(getReceivableOqcQuantitiesByJobId);
  const shortageQuantity = vi.mocked(getReceiptShortageQtyByJobId);

  // Các `tx.select` theo thứ tự service gọi: khoá phiếu, rồi các truy vấn con của từng bước.
  const queueTxSelects = (...selectResults: unknown[]) => {
    tx.select.mockReset();
    tx.select.mockReturnValue(chainable([]));
    for (const selectResult of selectResults) {
      tx.select.mockReturnValueOnce(chainable(selectResult));
    }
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
        productionJobs: { findFirst: vi.fn() },
      },
    };
    mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    purchaseOrderIdsByReceiptId.mockResolvedValue(new Map());
    receivedByLine.mockResolvedValue(new Map());
    qcCoverage.mockResolvedValue({
      total: 1,
      open: 0,
      openIqc: 0,
      finalCompleted: 1,
      hasFinalAssembly: false,
    });
    finalOperation.mockResolvedValue(undefined as never);
    passedOqcQuantity.mockResolvedValue({ okQty: 0, ngQty: 0 });
    shortageQuantity.mockResolvedValue({ okQty: 0, ngQty: 0 });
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
        // Trạng thái hai đơn mua, rồi đơn mua của từng dòng phiếu.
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

  describe('PRODUCTION receipts', () => {
    const productionReceipt = (overrides: Record<string, unknown> = {}) =>
      receiptRow({
        receiptType: InventoryReceiptType.PRODUCTION,
        supplierId: null,
        productionJobId: jobId,
        ...overrides,
      });
    const fgLine = (quantity: number) =>
      receiptLine({ itemId: 'item-fg', quantity });
    // `tx.select`: khoá phiếu, rồi tổng SL các phiếu PRODUCTION đã confirm của Job.
    const arrangeProduction = (options: {
      receiptQuantity: number;
      receivedSoFar?: number;
      receipt?: Record<string, unknown>;
    }) =>
      arrange(
        productionReceipt(options.receipt),
        [fgLine(options.receiptQuantity)],
        [{ okQty: options.receivedSoFar ?? 0, ngQty: 0 }],
      );

    beforeEach(() => {
      tx.query.productionJobs.findFirst.mockResolvedValue({
        itemId: 'item-fg',
        quantity: 100,
      });
      finalOperation.mockResolvedValue({ operationId: 'op-id' } as never);
      passedOqcQuantity.mockResolvedValue({ okQty: 60, ngQty: 0 });
    });

    it('rejects a PRODUCTION receipt without a job with 400 E179', async () => {
      arrange(productionReceipt({ productionJobId: null }), [fgLine(10)]);

      expect(await errorOf(confirm(ReceiptStockKind.FINISHED_GOODS))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E179,
      });
    });

    it('rejects a missing job with 404 E082', async () => {
      tx.query.productionJobs.findFirst.mockResolvedValue(undefined);
      arrangeProduction({ receiptQuantity: 10 });

      expect(await errorOf(confirm(ReceiptStockKind.FINISHED_GOODS))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E082,
      });
    });

    it('rejects a line of another item than the job with 400 E107', async () => {
      arrange(productionReceipt(), [
        receiptLine({ itemId: 'other-item', quantity: 10 }),
      ]);

      expect(await errorOf(confirm(ReceiptStockKind.FINISHED_GOODS))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E107,
      });
    });

    it.each([
      ['no QC line at all', { total: 0 }],
      ['an IQC still open', { openIqc: 1, open: 1 }],
    ])('rejects a job with %s with 400 E196', async (_, coverage) => {
      qcCoverage.mockResolvedValue({
        total: 1,
        open: 0,
        openIqc: 0,
        finalCompleted: 1,
        hasFinalAssembly: false,
        ...coverage,
      });
      arrangeProduction({ receiptQuantity: 10 });

      expect(await errorOf(confirm(ReceiptStockKind.FINISHED_GOODS))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E196,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rejects a job with a final assembly but no completed final QC with 400 E209', async () => {
      qcCoverage.mockResolvedValue({
        total: 2,
        open: 0,
        openIqc: 0,
        finalCompleted: 0,
        hasFinalAssembly: true,
      });
      arrangeProduction({ receiptQuantity: 10 });

      expect(await errorOf(confirm(ReceiptStockKind.FINISHED_GOODS))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E209,
      });
    });

    it('accepts receiving exactly the passed OQC quantity', async () => {
      arrangeProduction({ receiptQuantity: 40, receivedSoFar: 20 });

      await confirm(ReceiptStockKind.FINISHED_GOODS);

      expect(passedOqcQuantity).toHaveBeenCalledWith(tx, jobId);
      expect(setValues).toHaveBeenCalledWith(
        expect.objectContaining({
          status: InventoryDocumentStatus.PENDING_RECEIPT,
        }),
      );
    });

    it('rejects receiving more than the passed OQC quantity with 400 E196', async () => {
      arrangeProduction({ receiptQuantity: 41, receivedSoFar: 20 });

      expect(await errorOf(confirm(ReceiptStockKind.FINISHED_GOODS))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E196,
      });
    });

    it('counts the quantity already counted short by the warehouse against the passed OQC quantity', async () => {
      shortageQuantity.mockResolvedValue({ okQty: 10, ngQty: 0 });
      arrangeProduction({ receiptQuantity: 31, receivedSoFar: 20 });

      expect(
        await errorOf(confirm(ReceiptStockKind.FINISHED_GOODS)),
      ).toMatchObject({ errorCode: ErrorCode.E196 });
      expect(shortageQuantity).toHaveBeenCalledWith(tx, jobId);
    });

    it('rejects a job with an open QC line and no final operation with 400 E196', async () => {
      finalOperation.mockResolvedValue(undefined as never);
      qcCoverage.mockResolvedValue({
        total: 2,
        open: 1,
        openIqc: 0,
        finalCompleted: 1,
        hasFinalAssembly: false,
      });
      arrangeProduction({ receiptQuantity: 10 });

      expect(
        await errorOf(confirm(ReceiptStockKind.FINISHED_GOODS)),
      ).toMatchObject({ errorCode: ErrorCode.E196 });
      expect(passedOqcQuantity).not.toHaveBeenCalled();
    });

    it('accepts a job with no final operation when every QC line is completed', async () => {
      finalOperation.mockResolvedValue(undefined as never);
      arrangeProduction({ receiptQuantity: 10 });

      await confirm(ReceiptStockKind.FINISHED_GOODS);

      expect(setValues).toHaveBeenCalledTimes(1);
    });

    it('rejects receiving more than the planned job quantity with 400 E197', async () => {
      passedOqcQuantity.mockResolvedValue({ okQty: 500, ngQty: 0 });
      arrangeProduction({ receiptQuantity: 31, receivedSoFar: 70 });

      expect(await errorOf(confirm(ReceiptStockKind.FINISHED_GOODS))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E197,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('accepts receiving exactly the planned job quantity', async () => {
      passedOqcQuantity.mockResolvedValue({ okQty: 500, ngQty: 0 });
      arrangeProduction({ receiptQuantity: 30, receivedSoFar: 70 });

      await confirm(ReceiptStockKind.FINISHED_GOODS);

      expect(setValues).toHaveBeenCalledTimes(1);
    });

    it('does not run the OQC gate for a non-PRODUCTION receipt', async () => {
      arrange(receiptRow());

      await confirm();

      expect(qcCoverage).not.toHaveBeenCalled();
      expect(tx.query.productionJobs.findFirst).not.toHaveBeenCalled();
    });
  });
});
