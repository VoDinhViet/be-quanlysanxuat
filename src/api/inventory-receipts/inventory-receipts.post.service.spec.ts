import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  InventoryDocumentStatus,
  inventoryReceiptItems,
  inventoryReceipts,
  InventoryReceiptType,
  InventoryReferenceType,
  InventoryTransactionType,
  ProductionJobLogAction,
  productionJobLogs,
  productionJobs,
  ProductionJobStatus,
  ProductionOrderLogAction,
  productionOrderLogs,
  productionOrders,
  ProductionOrderStatus,
  PurchaseOrderStatus,
  ReceiptStockKind,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { areReceiptIqcInspectionsCompleted } from '../iqc/iqc.query.js';
import { cancelReceiptInspections } from '../iqc/iqc.write.js';
import { IqcService } from '../iqc/iqc.service.js';
import { getNcrTransferredQtyByJobId } from '../ncrs/ncrs.query.js';
import {
  closeNcrIfProductionOrdersDone,
  createNcrFromReceiptShortage,
} from '../ncrs/ncrs.write.js';
import { PaymentRequestsService } from '../payment-requests/payment-requests.service.js';
import { getReturnedQuantityByReceiptItemId } from '../supplier-returns/supplier-returns.query.js';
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
vi.mock('../iqc/iqc.query.js', () => ({
  areReceiptIqcInspectionsCompleted: vi.fn(),
}));
vi.mock('../iqc/iqc.write.js', () => ({ cancelReceiptInspections: vi.fn() }));
vi.mock('../oqc/oqc.query.js', async () => ({
  ...(await vi.importActual<object>('../oqc/oqc.query.js')),
  getJobFinalOperation: vi.fn(),
}));
vi.mock('../ncrs/ncrs.query.js', () => ({
  getReceiptShortageQtyByJobId: vi.fn(),
  getNcrTransferredQtyByJobId: vi.fn(),
}));
vi.mock('../ncrs/ncrs.write.js', () => ({
  createNcrFromReceiptShortage: vi.fn(),
  closeNcrIfProductionOrdersDone: vi.fn(),
}));
vi.mock('../supplier-returns/supplier-returns.query.js', () => ({
  getReturnedQuantityByReceiptItemId: vi.fn(),
}));

const receiptId = 'receipt-id';
const userId = 'user-id';
const jobId = 'job-id';
const productionOrderId = 'production-order-id';
const now = new Date('2026-11-30T05:00:00Z');
const receiptDate = new Date('2026-11-28T00:00:00Z');

const receiptRow = (overrides: Record<string, unknown> = {}) => ({
  id: receiptId,
  status: InventoryDocumentStatus.PENDING_RECEIPT,
  receiptType: InventoryReceiptType.PURCHASE,
  receiptDate,
  productionJobId: null,
  ...overrides,
});
const receiptLine = (overrides: Record<string, unknown> = {}) => ({
  id: 'line-1',
  itemId: 'item-1',
  quantity: 5,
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

describe('InventoryReceiptsService post and cancel', () => {
  let service: InventoryReceiptsService;
  let mockDb: { transaction: Mock };
  let tx: {
    select: Mock;
    insert: Mock;
    update: Mock;
    query: Record<string, Record<string, Mock>>;
  };
  let setValues: Mock;
  let insertValues: Mock;
  let updateResult: unknown[];
  let postDocument: Mock;
  let createIfOrderCompleted: Mock;
  const purchaseOrderIdsByReceiptId = vi.mocked(
    getPurchaseOrderIdsByReceiptIds,
  );
  const iqcCompleted = vi.mocked(areReceiptIqcInspectionsCompleted);
  const returnedQuantity = vi.mocked(getReturnedQuantityByReceiptItemId);
  const ncrTransferredQuantity = vi.mocked(getNcrTransferredQtyByJobId);

  // Các `tx.select` theo thứ tự service gọi: khoá phiếu, rồi các truy vấn con của từng bước.
  const queueTxSelects = (...selectResults: unknown[]) => {
    tx.select.mockReset();
    tx.select.mockReturnValue(chainable([]));
    for (const selectResult of selectResults) {
      tx.select.mockReturnValueOnce(chainable(selectResult));
    }
  };
  const post = (
    countedLines?: {
      receiptItemId: string;
      actualQuantity: number;
      note?: string;
    }[],
    stockKind = ReceiptStockKind.MATERIAL,
  ) => service.postInventoryReceipt(receiptId, userId, stockKind, countedLines);
  const cancel = () =>
    service.cancelInventoryReceipt(receiptId, ReceiptStockKind.MATERIAL);
  const updatesOf = (table: unknown) =>
    (tx.update.mock.calls as unknown[][]).flatMap((call, position) =>
      call[0] === table
        ? [(setValues.mock.calls[position] as unknown[])[0]]
        : [],
    );
  const insertedInto = (table: unknown) =>
    (tx.insert.mock.calls as unknown[][]).flatMap((call, position) =>
      call[0] === table
        ? [(insertValues.mock.calls[position] as unknown[])[0]]
        : [],
    );
  const postedLines = () =>
    (
      (postDocument.mock.calls[0] as unknown[])[1] as {
        lines: { itemId: string; signedQuantity: number; type: string }[];
      }
    ).lines;

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.useFakeTimers({
      now,
      toFake: ['Date'],
    });
    updateResult = [{ id: jobId }];
    setValues = vi.fn((): unknown => chainable(updateResult));
    insertValues = vi.fn((): unknown => chainable(undefined));
    tx = {
      select: vi.fn(),
      insert: vi.fn(() => ({ values: insertValues })),
      update: vi.fn(() => ({ set: setValues })),
      query: {
        inventoryReceiptItems: {
          findMany: vi.fn().mockResolvedValue([receiptLine()]),
        },
      },
    };
    mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    postDocument = vi.fn().mockResolvedValue(undefined);
    createIfOrderCompleted = vi.fn().mockResolvedValue(undefined);
    purchaseOrderIdsByReceiptId.mockResolvedValue(new Map());
    iqcCompleted.mockResolvedValue(true);
    returnedQuantity.mockResolvedValue(new Map());
    ncrTransferredQuantity.mockResolvedValue(0);
    queueTxSelects([receiptRow()]);

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryReceiptsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: {} },
        { provide: InventoryPostingService, useValue: { postDocument } },
        { provide: IqcService, useValue: {} },
        {
          provide: PaymentRequestsService,
          useValue: { createIfOrderCompleted },
        },
        { provide: PdfRendererService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(InventoryReceiptsService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('postInventoryReceipt status checks', () => {
    it('rejects an unknown receipt, or one of the other stock kind, with 404 E096', async () => {
      queueTxSelects([]);

      expect(await errorOf(post())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E096,
      });
      expect(postDocument).not.toHaveBeenCalled();
    });

    it.each([
      InventoryDocumentStatus.DRAFT,
      InventoryDocumentStatus.POSTED,
      InventoryDocumentStatus.CANCELLED,
    ])(
      'rejects posting a %s receipt with 409 E098 and posts nothing',
      async (status) => {
        queueTxSelects([receiptRow({ status })]);

        expect(await errorOf(post())).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E098,
        });
        expect(postDocument).not.toHaveBeenCalled();
        expect(tx.update).not.toHaveBeenCalled();
        expect(createIfOrderCompleted).not.toHaveBeenCalled();
      },
    );

    it('does not look at IQC for a PENDING_RECEIPT receipt', async () => {
      await post();

      expect(iqcCompleted).not.toHaveBeenCalled();
    });

    it.each([
      InventoryDocumentStatus.PENDING_IQC,
      InventoryDocumentStatus.IQC_COMPLETED,
    ])(
      'rejects a %s receipt with an IQC not completed with 409 E153',
      async (status) => {
        queueTxSelects([receiptRow({ status })]);
        iqcCompleted.mockResolvedValue(false);

        expect(await errorOf(post())).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E153,
        });
        expect(iqcCompleted).toHaveBeenCalledWith(tx, receiptId);
        expect(postDocument).not.toHaveBeenCalled();
        expect(tx.update).not.toHaveBeenCalled();
      },
    );

    it.each([
      InventoryDocumentStatus.PENDING_IQC,
      InventoryDocumentStatus.IQC_COMPLETED,
    ])('posts a %s receipt once every IQC is completed', async (status) => {
      queueTxSelects([receiptRow({ status })]);

      await post();

      expect(postDocument).toHaveBeenCalledTimes(1);
    });
  });

  describe('purchase orders of the lines', () => {
    it('rejects a missing order with 404 E121 and posts nothing', async () => {
      purchaseOrderIdsByReceiptId.mockResolvedValue(
        new Map([[receiptId, ['po-1', 'po-2']]]),
      );
      queueTxSelects([receiptRow()], [{ status: PurchaseOrderStatus.ORDERED }]);

      expect(await errorOf(post())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E121,
      });
      expect(postDocument).not.toHaveBeenCalled();
    });

    it('rejects an order cancelled since the confirm with 400 E145 and posts nothing', async () => {
      purchaseOrderIdsByReceiptId.mockResolvedValue(
        new Map([[receiptId, ['po-1']]]),
      );
      queueTxSelects(
        [receiptRow()],
        [{ status: PurchaseOrderStatus.CANCELLED }],
      );

      expect(await errorOf(post())).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E145,
      });
      expect(postDocument).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });
  });

  describe('posting the stock', () => {
    it('posts the lines to the ledger with the receipt date and the caller', async () => {
      tx.query.inventoryReceiptItems.findMany.mockResolvedValue([
        receiptLine({ id: 'line-1', itemId: 'item-1', quantity: 5 }),
        receiptLine({ id: 'line-2', itemId: 'item-2', quantity: 2.5 }),
      ]);

      await post();

      expect(postDocument).toHaveBeenCalledWith(tx, {
        referenceType: InventoryReferenceType.INVENTORY_RECEIPT,
        referenceId: receiptId,
        transactionDate: receiptDate,
        createdBy: userId,
        lines: [
          {
            itemId: 'item-1',
            signedQuantity: 5,
            type: InventoryTransactionType.RECEIPT,
          },
          {
            itemId: 'item-2',
            signedQuantity: 2.5,
            type: InventoryTransactionType.RECEIPT,
          },
        ],
      });
    });

    it.each([
      [InventoryReceiptType.PURCHASE, InventoryTransactionType.RECEIPT],
      [InventoryReceiptType.RETURN, InventoryTransactionType.RECEIPT],
      [InventoryReceiptType.OTHER, InventoryTransactionType.RECEIPT],
      [InventoryReceiptType.PRODUCTION, InventoryTransactionType.PRODUCTION_IN],
    ])('posts a %s receipt as %s', async (receiptType, transactionType) => {
      queueTxSelects([receiptRow({ receiptType })]);

      await post();

      expect(postedLines()).toEqual([
        expect.objectContaining({ type: transactionType }),
      ]);
    });

    it('nets the quantity returned to the supplier off each receipt line', async () => {
      tx.query.inventoryReceiptItems.findMany.mockResolvedValue([
        receiptLine({ id: 'line-1', itemId: 'item-1', quantity: 10 }),
        // Cùng vật tư ở dòng khác (đơn mua khác) không bị trừ lẫn nhau.
        receiptLine({ id: 'line-2', itemId: 'item-1', quantity: 10 }),
      ]);
      returnedQuantity.mockResolvedValue(new Map([['line-1', 4]]));

      await post();

      expect(returnedQuantity).toHaveBeenCalledWith(tx, receiptId);
      expect(postedLines().map((line) => line.signedQuantity)).toEqual([6, 10]);
    });

    it('drops a line whose whole quantity was returned, and never posts a negative line', async () => {
      tx.query.inventoryReceiptItems.findMany.mockResolvedValue([
        receiptLine({ id: 'line-1', itemId: 'item-1', quantity: 5 }),
        receiptLine({ id: 'line-2', itemId: 'item-2', quantity: 5 }),
        receiptLine({ id: 'line-3', itemId: 'item-3', quantity: 5 }),
      ]);
      returnedQuantity.mockResolvedValue(
        new Map([
          ['line-1', 5],
          ['line-2', 7],
        ]),
      );

      await post();

      expect(postedLines()).toEqual([
        expect.objectContaining({ itemId: 'item-3', signedQuantity: 5 }),
      ]);
    });

    it('still marks the receipt POSTED when every line was returned', async () => {
      returnedQuantity.mockResolvedValue(new Map([['line-1', 5]]));

      await post();

      expect(postedLines()).toEqual([]);
      expect(updatesOf(inventoryReceipts)).toHaveLength(1);
    });

    it('marks the receipt POSTED with the poster only after the ledger write', async () => {
      await post();

      expect(tx.update).toHaveBeenCalledWith(inventoryReceipts);
      expect(updatesOf(inventoryReceipts)).toEqual([
        {
          status: InventoryDocumentStatus.POSTED,
          postedBy: userId,
          postedAt: now,
        },
      ]);
      expect(postDocument.mock.invocationCallOrder[0]).toBeLessThan(
        setValues.mock.invocationCallOrder[0],
      );
    });

    it('does not mark the receipt POSTED nor create payment requests when the ledger write fails', async () => {
      purchaseOrderIdsByReceiptId.mockResolvedValue(
        new Map([[receiptId, ['po-1']]]),
      );
      queueTxSelects([receiptRow()], [{ status: PurchaseOrderStatus.ORDERED }]);
      postDocument.mockRejectedValue(new Error('ledger failed'));

      await expect(post()).rejects.toThrow('ledger failed');

      expect(tx.update).not.toHaveBeenCalled();
      expect(createIfOrderCompleted).not.toHaveBeenCalled();
    });
  });

  describe('payment request when the order is fully received', () => {
    it('asks for a payment request of every purchase order of the receipt, in the same transaction', async () => {
      purchaseOrderIdsByReceiptId.mockResolvedValue(
        new Map([[receiptId, ['po-1', 'po-2']]]),
      );
      queueTxSelects(
        [receiptRow()],
        [
          { status: PurchaseOrderStatus.ORDERED },
          { status: PurchaseOrderStatus.ORDERED },
        ],
      );

      await post();

      expect(createIfOrderCompleted.mock.calls).toEqual([
        [tx, 'po-1'],
        [tx, 'po-2'],
      ]);
      expect(setValues.mock.invocationCallOrder[0]).toBeLessThan(
        createIfOrderCompleted.mock.invocationCallOrder[0],
      );
    });

    it('does not ask for any payment request when no line belongs to a purchase order', async () => {
      await post();

      expect(createIfOrderCompleted).not.toHaveBeenCalled();
    });
  });

  describe('counted quantities of a PRODUCTION receipt', () => {
    const productionReceipt = () =>
      receiptRow({
        receiptType: InventoryReceiptType.PRODUCTION,
        productionJobId: jobId,
      });
    // Lần đọc dòng thứ nhất là lúc đối chiếu SL đếm, lần thứ hai là lúc ghi sổ.
    const readLines = (
      linesForCounting: unknown[],
      linesForPosting = linesForCounting,
    ) =>
      tx.query.inventoryReceiptItems.findMany
        .mockReset()
        .mockResolvedValueOnce(linesForCounting)
        .mockResolvedValueOnce(linesForPosting);

    beforeEach(() => {
      queueTxSelects([productionReceipt()]);
    });

    it('ignores counted lines on a receipt that is not PRODUCTION', async () => {
      queueTxSelects([receiptRow()]);

      await post([{ receiptItemId: 'line-1', actualQuantity: 1 }]);

      expect(tx.query.inventoryReceiptItems.findMany).toHaveBeenCalledTimes(1);
      expect(createNcrFromReceiptShortage).not.toHaveBeenCalled();
      expect(updatesOf(inventoryReceiptItems)).toEqual([]);
    });

    it('ignores counted lines on a PRODUCTION receipt without a job', async () => {
      queueTxSelects([
        receiptRow({ receiptType: InventoryReceiptType.PRODUCTION }),
      ]);

      await post([{ receiptItemId: 'line-1', actualQuantity: 1 }]);

      expect(createNcrFromReceiptShortage).not.toHaveBeenCalled();
    });

    it('posts the full quantity when no counted line is sent', async () => {
      await post();

      expect(postedLines()).toEqual([
        expect.objectContaining({ signedQuantity: 5 }),
      ]);
      expect(createNcrFromReceiptShortage).not.toHaveBeenCalled();
    });

    it('changes nothing when the counted quantity equals the receipt quantity', async () => {
      readLines([receiptLine({ quantity: 5 })]);

      await post([{ receiptItemId: 'line-1', actualQuantity: 5 }]);

      expect(updatesOf(inventoryReceiptItems)).toEqual([]);
      expect(createNcrFromReceiptShortage).not.toHaveBeenCalled();
    });

    it('treats a floating-point difference below the third decimal as no shortage', async () => {
      readLines([receiptLine({ quantity: 0.3 })]);

      await post([{ receiptItemId: 'line-1', actualQuantity: 0.1 + 0.2 }]);

      expect(createNcrFromReceiptShortage).not.toHaveBeenCalled();
    });

    it('overwrites a short line with the counted quantity and opens an NCR for the shortage', async () => {
      readLines(
        [receiptLine({ quantity: 10 })],
        [receiptLine({ quantity: 7 })],
      );

      await post([
        { receiptItemId: 'line-1', actualQuantity: 7, note: '  Hỏng 3 cái  ' },
      ]);

      expect(updatesOf(inventoryReceiptItems)).toEqual([
        { quantity: 7, note: 'Hỏng 3 cái' },
      ]);
      expect(createNcrFromReceiptShortage).toHaveBeenCalledWith(tx, {
        inventoryReceiptId: receiptId,
        productionJobId: jobId,
        shortageQty: 3,
        defectDescription: 'Hỏng 3 cái',
        userId,
      });
      expect(postedLines()).toEqual([
        expect.objectContaining({ signedQuantity: 7 }),
      ]);
    });

    it('leaves the lines it was not given at their own quantity', async () => {
      readLines(
        [
          receiptLine({ id: 'line-1', quantity: 10 }),
          receiptLine({ id: 'line-2', itemId: 'item-2', quantity: 4 }),
        ],
        [
          receiptLine({ id: 'line-1', quantity: 8 }),
          receiptLine({ id: 'line-2', itemId: 'item-2', quantity: 4 }),
        ],
      );

      await post([
        { receiptItemId: 'line-1', actualQuantity: 8, note: 'Thiếu 2' },
      ]);

      expect(postedLines().map((line) => line.signedQuantity)).toEqual([8, 4]);
      expect(createNcrFromReceiptShortage).toHaveBeenCalledTimes(1);
    });

    it('rejects a counted quantity above the receipt quantity with 400 E332 and posts nothing', async () => {
      readLines([receiptLine({ quantity: 10 })]);

      expect(
        await errorOf(post([{ receiptItemId: 'line-1', actualQuantity: 11 }])),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E332 });
      expect(postDocument).not.toHaveBeenCalled();
      expect(createNcrFromReceiptShortage).not.toHaveBeenCalled();
    });

    it.each([undefined, '', '   '])(
      'rejects a short line with note %j with 400 E333 and posts nothing',
      async (note) => {
        readLines([receiptLine({ quantity: 10 })]);

        expect(
          await errorOf(
            post([{ receiptItemId: 'line-1', actualQuantity: 9, note }]),
          ),
        ).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E333,
        });
        expect(updatesOf(inventoryReceiptItems)).toEqual([]);
        expect(createNcrFromReceiptShortage).not.toHaveBeenCalled();
        expect(postDocument).not.toHaveBeenCalled();
      },
    );

    it('rejects a counted line that is not on the receipt with 404 E100', async () => {
      readLines([receiptLine({ id: 'line-1' })]);

      expect(
        await errorOf(
          post([{ receiptItemId: 'other-line', actualQuantity: 1 }]),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E100 });
      expect(postDocument).not.toHaveBeenCalled();
    });

    it('rejects the same line counted twice with 404 E100', async () => {
      readLines([receiptLine({ id: 'line-1', quantity: 10 })]);

      expect(
        await errorOf(
          post([
            { receiptItemId: 'line-1', actualQuantity: 5, note: 'a' },
            { receiptItemId: 'line-1', actualQuantity: 6, note: 'b' },
          ]),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E100 });
      expect(createNcrFromReceiptShortage).not.toHaveBeenCalled();
    });
  });

  describe('closing the job and the production order', () => {
    const productionReceipt = () =>
      receiptRow({
        receiptType: InventoryReceiptType.PRODUCTION,
        productionJobId: jobId,
      });
    const waitingJob = (overrides: Record<string, unknown> = {}) => ({
      quantity: 100,
      status: ProductionJobStatus.WAITING_DELIVERY,
      productionOrderId,
      ...overrides,
    });
    // `tx.select`: khoá phiếu, Job, tổng SL đã confirm, các Job anh em, NCR gốc của LSX.
    const arrangeClosing = (options: {
      job?: Record<string, unknown> | null;
      receivedTotal?: number;
      siblingStatuses?: ProductionJobStatus[];
      ncrId?: string | null;
    }) => {
      // Cùng một kết quả cho UPDATE đóng Job và UPDATE đóng LSX (trả `ncrId`).
      updateResult = [{ id: jobId, ncrId: options.ncrId ?? null }];
      queueTxSelects(
        [productionReceipt()],
        options.job === null ? [] : [waitingJob(options.job)],
        [{ okQty: options.receivedTotal ?? 100, ngQty: 0 }],
        (options.siblingStatuses ?? [ProductionJobStatus.COMPLETED]).map(
          (status) => ({ status }),
        ),
      );
    };

    it('does nothing for a receipt that is not PRODUCTION', async () => {
      await post();

      expect(updatesOf(productionJobs)).toEqual([]);
    });

    it.each([
      ['does not exist', null],
      ['is not WAITING_DELIVERY', { status: ProductionJobStatus.IN_PROGRESS }],
    ])('does not close a job that %s', async (_, job) => {
      arrangeClosing({ job });

      await post();

      expect(updatesOf(productionJobs)).toEqual([]);
      expect(insertedInto(productionJobLogs)).toEqual([]);
    });

    it('keeps the job open while the received quantity is below the planned quantity', async () => {
      arrangeClosing({ receivedTotal: 60 });

      await post();

      expect(updatesOf(productionJobs)).toEqual([]);
    });

    it('counts the part moved to an NCR as handled', async () => {
      ncrTransferredQuantity.mockResolvedValue(40);
      arrangeClosing({ receivedTotal: 60 });

      await post();

      expect(ncrTransferredQuantity).toHaveBeenCalledWith(tx, jobId);
      expect(updatesOf(productionJobs)).toHaveLength(1);
    });

    it('completes the job with a log once the planned quantity is received', async () => {
      arrangeClosing({});

      await post();

      expect(updatesOf(productionJobs)).toEqual([
        {
          status: ProductionJobStatus.COMPLETED,
          completedBy: userId,
          completedAt: now,
        },
      ]);
      expect(insertedInto(productionJobLogs)).toEqual([
        expect.objectContaining({
          productionJobId: jobId,
          action: ProductionJobLogAction.COMPLETED,
          performedBy: userId,
        }),
      ]);
    });

    it('writes no log and does not touch the order when another receipt closed the job first', async () => {
      arrangeClosing({});
      updateResult = [];

      await post();

      expect(insertedInto(productionJobLogs)).toEqual([]);
      expect(updatesOf(productionOrders)).toEqual([]);
      expect(insertedInto(productionOrderLogs)).toEqual([]);
    });

    it('keeps the production order open while a sibling job is not COMPLETED', async () => {
      arrangeClosing({
        siblingStatuses: [
          ProductionJobStatus.COMPLETED,
          ProductionJobStatus.WAITING_DELIVERY,
        ],
      });

      await post();

      expect(updatesOf(productionJobs)).toHaveLength(1);
      expect(updatesOf(productionOrders)).toEqual([]);
      expect(closeNcrIfProductionOrdersDone).not.toHaveBeenCalled();
    });

    it('completes the production order with a log when every job is COMPLETED', async () => {
      arrangeClosing({});

      await post();

      expect(updatesOf(productionOrders)).toEqual([
        { status: ProductionOrderStatus.COMPLETED },
      ]);
      expect(insertedInto(productionOrderLogs)).toEqual([
        expect.objectContaining({
          productionOrderId,
          action: ProductionOrderLogAction.COMPLETED,
          performedBy: userId,
        }),
      ]);
      expect(closeNcrIfProductionOrdersDone).not.toHaveBeenCalled();
    });

    it('also tries to close the source NCR when the production order came from one', async () => {
      arrangeClosing({ ncrId: 'ncr-id' });

      await post();

      expect(closeNcrIfProductionOrdersDone).toHaveBeenCalledWith(
        tx,
        'ncr-id',
        userId,
      );
    });
  });

  describe('cancelInventoryReceipt', () => {
    it('rejects an unknown receipt, or one of the other stock kind, with 404 E096', async () => {
      queueTxSelects([]);

      expect(await errorOf(cancel())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E096,
      });
      expect(cancelReceiptInspections).not.toHaveBeenCalled();
    });

    it('rejects cancelling twice with 409 E098', async () => {
      queueTxSelects([
        receiptRow({ status: InventoryDocumentStatus.CANCELLED }),
      ]);

      expect(await errorOf(cancel())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E098,
      });
      expect(cancelReceiptInspections).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rejects a POSTED receipt with 409 E289: stock is reversed through a supplier return', async () => {
      queueTxSelects([receiptRow({ status: InventoryDocumentStatus.POSTED })]);

      expect(await errorOf(cancel())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E289,
      });
      expect(cancelReceiptInspections).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it.each([
      InventoryDocumentStatus.DRAFT,
      InventoryDocumentStatus.PENDING_RECEIPT,
      InventoryDocumentStatus.PENDING_IQC,
      InventoryDocumentStatus.IQC_COMPLETED,
    ])(
      'cancels a %s receipt together with its inspections, without touching stock',
      async (status) => {
        queueTxSelects([receiptRow({ status })]);

        await cancel();

        expect(cancelReceiptInspections).toHaveBeenCalledWith(tx, receiptId);
        expect(updatesOf(inventoryReceipts)).toEqual([
          { status: InventoryDocumentStatus.CANCELLED },
        ]);
        expect(postDocument).not.toHaveBeenCalled();
        expect(
          vi.mocked(cancelReceiptInspections).mock.invocationCallOrder[0],
        ).toBeLessThan(setValues.mock.invocationCallOrder[0]);
      },
    );

    it('leaves the receipt as it is when an inspection cannot be cancelled (a POSTED supplier return, E290)', async () => {
      vi.mocked(cancelReceiptInspections).mockRejectedValueOnce(
        new AppException(ErrorCode.E290, HttpStatus.CONFLICT),
      );

      expect(await errorOf(cancel())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E290,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });
  });
});
