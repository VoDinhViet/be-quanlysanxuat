import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import {
  DocumentType,
  generateDocumentCode,
} from '../../common/utils/document-sequence.js';
import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  InventoryIssueType,
  inventoryIssueItems,
  inventoryIssues,
  outboundOrders,
  OutboundOrderInvoiceStatus,
  OutboundOrderStatus,
  StockQualityStatus,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { getInventoryBalancesForUpdate } from '../inventory/item-stock.query.js';
import { getJobFinalOperation, getJobQcCoverage } from '../oqc/oqc.query.js';
import { getOutboundHeldQuantities } from './outbound-orders.query.js';
import { OutboundOrdersService } from './outbound-orders.service.js';

vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));
vi.mock('../inventory/item-stock.query.js', async () => ({
  ...(await vi.importActual<object>('../inventory/item-stock.query.js')),
  getInventoryBalancesForUpdate: vi.fn(),
}));
vi.mock('./outbound-orders.query.js', async () => ({
  ...(await vi.importActual<object>('./outbound-orders.query.js')),
  getOutboundHeldQuantities: vi.fn(),
}));
vi.mock('../oqc/oqc.query.js', async () => ({
  ...(await vi.importActual<object>('../oqc/oqc.query.js')),
  getJobQcCoverage: vi.fn(),
  getJobFinalOperation: vi.fn(),
}));

vi.mock('../orders/orders.query.js', async () => ({
  ...(await vi.importActual<object>('../orders/orders.query.js')),
  issuedQuantityByOrderItemIdSubquery: vi.fn(() => ({})),
}));

const outboundOrderId = 'outbound-order-id';
const userId = 'user-id';
const itemId = 'item-id';
const jobId = 'job-id';
const noQcLots = { total: 0, open: 0, openIqc: 0, finalCompleted: 0 };

describe('OutboundOrdersService status transitions', () => {
  let service: OutboundOrdersService;
  let insertedValues: Mock;
  let updatedValues: Mock;
  let tx: {
    select: Mock;
    selectDistinct: Mock;
    insert: Mock;
    update: Mock;
  };
  const generateCode = vi.mocked(generateDocumentCode);
  const lockBalances = vi.mocked(getInventoryBalancesForUpdate);
  const heldByOthers = vi.mocked(getOutboundHeldQuantities);
  const qcCoverage = vi.mocked(getJobQcCoverage);
  const finalOperation = vi.mocked(getJobFinalOperation);

  let queuedSelects: unknown[];
  const queueSelects = (...selectResults: unknown[]) => {
    queuedSelects.push(...selectResults);
  };
  const lockedOutboundOrder = (status: OutboundOrderStatus) => [
    { id: outboundOrderId, status },
  ];
  const lines = (quantity: number) => [{ itemId, quantity, ngQuantity: 0 }];
  const setStock = (onHand: number, heldByOtherOrders = 0) => {
    lockBalances.mockResolvedValue([
      { itemId, qualityStatus: StockQualityStatus.OK, quantity: onHand },
    ]);
    heldByOthers.mockResolvedValue(
      new Map([[itemId, { okQty: heldByOtherOrders, ngQty: 0 }]]),
    );
  };
  const setJobLines = (...jobIds: (string | null)[]) => {
    tx.selectDistinct.mockReturnValue(
      chainable(jobIds.map((productionJobId) => ({ productionJobId }))),
    );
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
  const valuesOfInsert = (table: unknown) => {
    const position = tx.insert.mock.calls.findIndex(
      (call: unknown[]) => call[0] === table,
    );
    return (insertedValues.mock.calls[position] as unknown[])[0];
  };
  const noWrites = () => {
    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.insert).not.toHaveBeenCalled();
  };

  beforeEach(async () => {
    insertedValues = chainableMock([{ id: 'issue-id' }]);
    updatedValues = chainableMock(undefined);
    tx = {
      select: vi.fn(),
      selectDistinct: vi.fn(),
      insert: vi.fn(() => ({ values: insertedValues })),
      update: vi.fn(() => ({ set: updatedValues })),
    };
    const mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };
    queuedSelects = [];
    // Các truy vấn của `ensureOutboundLinesFulfillable` (khoá dòng đơn, kiểm SL) có cột riêng; còn
    // lại trả theo thứ tự đã xếp hàng.
    tx.select.mockImplementation((fields?: object): unknown => {
      const columns = Object.keys(fields ?? {}).join();
      if (
        columns === 'lineStatus,orderStatus,orderDeletedAt' ||
        columns === 'orderItemId'
      ) {
        return chainable([]);
      }
      return chainable(queuedSelects.shift());
    });
    setStock(100);
    setJobLines(null);
    qcCoverage.mockResolvedValue({
      ...noQcLots,
      hasFinalAssembly: false,
    });
    finalOperation.mockResolvedValue(undefined as never);
    generateCode.mockResolvedValue('PXK-2026-00001');

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutboundOrdersService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(OutboundOrdersService);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  describe('sendOutboundOrder', () => {
    it('rejects an unknown document with 404 E195', async () => {
      queueSelects([]);

      const error = await errorOf(
        service.sendOutboundOrder(outboundOrderId, userId),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E195,
      });
      noWrites();
    });

    it.each([
      OutboundOrderStatus.PENDING_APPROVAL,
      OutboundOrderStatus.PENDING_DELIVERY,
      OutboundOrderStatus.DELIVERED,
      OutboundOrderStatus.CANCELLED,
    ])(
      'rejects a %s document with 409 E239 before any other check',
      async (status) => {
        queueSelects(lockedOutboundOrder(status));

        const error = await errorOf(
          service.sendOutboundOrder(outboundOrderId, userId),
        );

        expect(error).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E239,
        });
        expect(tx.selectDistinct).not.toHaveBeenCalled();
        expect(lockBalances).not.toHaveBeenCalled();
        noWrites();
      },
    );

    it.each([OutboundOrderStatus.DRAFT, OutboundOrderStatus.REJECTED])(
      'moves a %s document to PENDING_APPROVAL, records the sender and clears the rejection reason',
      async (status) => {
        queueSelects(lockedOutboundOrder(status), lines(5));

        await service.sendOutboundOrder(outboundOrderId, userId);

        expect(tx.update).toHaveBeenCalledWith(outboundOrders);
        expect(updatedValues).toHaveBeenCalledWith({
          status: OutboundOrderStatus.PENDING_APPROVAL,
          sentBy: userId,
          sentAt: expect.any(Date) as Date,
          rejectionReason: null,
        });
      },
    );

    it('runs the QC gate before the stock check', async () => {
      queueSelects(lockedOutboundOrder(OutboundOrderStatus.DRAFT), lines(5));
      setJobLines(jobId);

      const error = await errorOf(
        service.sendOutboundOrder(outboundOrderId, userId),
      );

      expect(error.errorCode).toBe(ErrorCode.E205);
      expect(lockBalances).not.toHaveBeenCalled();
      noWrites();
    });

    it('rejects with 409 E194 when the lines exceed the stock and leaves the status alone', async () => {
      queueSelects(lockedOutboundOrder(OutboundOrderStatus.DRAFT), lines(6));
      setStock(10, 5);

      const error = await errorOf(
        service.sendOutboundOrder(outboundOrderId, userId),
      );

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E194,
      });
      noWrites();
    });
  });

  describe('NG compartment on send', () => {
    const ngLines = [{ itemId, quantity: 2, ngQuantity: 3 }];
    const setStockByQualityStatus = (okOnHand: number, ngOnHand: number) => {
      lockBalances.mockResolvedValue([
        { itemId, qualityStatus: StockQualityStatus.OK, quantity: okOnHand },
        { itemId, qualityStatus: StockQualityStatus.NG, quantity: ngOnHand },
      ]);
      heldByOthers.mockResolvedValue(new Map());
    };

    it('rejects with 409 E194 when the NG quantity exceeds the NG stock even if the OK stock is plentiful', async () => {
      queueSelects(lockedOutboundOrder(OutboundOrderStatus.DRAFT), ngLines);
      setStockByQualityStatus(100, 2);

      const error = await errorOf(
        service.sendOutboundOrder(outboundOrderId, userId),
      );

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E194,
      });
      noWrites();
    });

    it('sends when each compartment covers its own quantity', async () => {
      queueSelects(lockedOutboundOrder(OutboundOrderStatus.DRAFT), ngLines);
      setStockByQualityStatus(2, 3);

      await service.sendOutboundOrder(outboundOrderId, userId);

      expect(tx.update).toHaveBeenCalledWith(outboundOrders);
    });
  });

  describe('QC gate on send', () => {
    const sendWithJob = async () => {
      queueSelects(lockedOutboundOrder(OutboundOrderStatus.DRAFT), lines(1));
      await service.sendOutboundOrder(outboundOrderId, userId);
    };
    const setCoverage = (
      coverage: Partial<typeof noQcLots>,
      hasFinalOperation: boolean,
    ) => {
      setJobLines(jobId);
      qcCoverage.mockResolvedValue({
        ...noQcLots,
        ...coverage,
        hasFinalAssembly: hasFinalOperation,
      });
      finalOperation.mockResolvedValue(
        hasFinalOperation
          ? ({ operationId: 'final-operation-id' } as never)
          : (undefined as never),
      );
    };

    it('does not look at QC for lines without a job', async () => {
      setJobLines(null, null);

      await sendWithJob();

      expect(qcCoverage).not.toHaveBeenCalled();
    });

    it('rejects a job with no QC lot at all with 409 E205', async () => {
      setCoverage({ total: 0, open: 0 }, false);

      const error = await errorOf(sendWithJob());

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E205,
      });
      noWrites();
    });

    it('rejects a job that still has an open IQC lot', async () => {
      setCoverage({ total: 2, open: 1, openIqc: 1, finalCompleted: 1 }, true);

      const error = await errorOf(sendWithJob());

      expect(error.errorCode).toBe(ErrorCode.E205);
    });

    it('rejects a job with a final OQC operation but no completed final lot', async () => {
      setCoverage({ total: 1, open: 0, finalCompleted: 0 }, true);

      const error = await errorOf(sendWithJob());

      expect(error.errorCode).toBe(ErrorCode.E205);
    });

    it('lets a job with one completed final lot through even when another lot is open', async () => {
      setCoverage({ total: 2, open: 1, openIqc: 0, finalCompleted: 1 }, true);

      await expect(sendWithJob()).resolves.toBeUndefined();
    });

    it('rejects a job without a final operation while any QC row is still open', async () => {
      setCoverage({ total: 2, open: 1, openIqc: 0 }, false);

      const error = await errorOf(sendWithJob());

      expect(error.errorCode).toBe(ErrorCode.E205);
    });

    it('lets a job without a final operation through once every QC row is completed', async () => {
      setCoverage({ total: 2, open: 0 }, false);

      await expect(sendWithJob()).resolves.toBeUndefined();
    });

    it('checks every distinct job and fails on the first one that is not covered', async () => {
      setJobLines('job-ok', 'job-bad');
      qcCoverage
        .mockResolvedValueOnce({
          ...noQcLots,
          total: 1,
          finalCompleted: 1,
          hasFinalAssembly: true,
        })
        .mockResolvedValueOnce({ ...noQcLots, hasFinalAssembly: true });
      finalOperation.mockResolvedValue({
        operationId: 'operation-id',
      } as never);
      queueSelects(lockedOutboundOrder(OutboundOrderStatus.DRAFT), lines(1));

      const error = await errorOf(
        service.sendOutboundOrder(outboundOrderId, userId),
      );

      expect(error.errorCode).toBe(ErrorCode.E205);
      expect(qcCoverage).toHaveBeenCalledTimes(2);
      expect(qcCoverage).toHaveBeenNthCalledWith(2, tx, 'job-bad');
    });
  });

  describe('approveOutboundOrder', () => {
    it('rejects an unknown document with 404 E195', async () => {
      queueSelects([]);

      const error = await errorOf(
        service.approveOutboundOrder(outboundOrderId, userId),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E195,
      });
      noWrites();
    });

    it.each([
      OutboundOrderStatus.DRAFT,
      OutboundOrderStatus.PENDING_DELIVERY,
      OutboundOrderStatus.REJECTED,
      OutboundOrderStatus.DELIVERED,
      OutboundOrderStatus.CANCELLED,
    ])('rejects a %s document with 409 E240', async (status) => {
      queueSelects(lockedOutboundOrder(status));

      const error = await errorOf(
        service.approveOutboundOrder(outboundOrderId, userId),
      );

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E240,
      });
      expect(lockBalances).not.toHaveBeenCalled();
      noWrites();
    });

    it('re-checks the stock and writes nothing when it dropped since the send', async () => {
      queueSelects(
        lockedOutboundOrder(OutboundOrderStatus.PENDING_APPROVAL),
        lines(6),
      );
      setStock(5);

      const error = await errorOf(
        service.approveOutboundOrder(outboundOrderId, userId),
      );

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E194,
      });
      noWrites();
    });

    it('does not run the QC gate again', async () => {
      queueSelects(
        lockedOutboundOrder(OutboundOrderStatus.PENDING_APPROVAL),
        lines(1),
        [],
      );
      setJobLines(jobId);

      await service.approveOutboundOrder(outboundOrderId, userId);

      expect(tx.selectDistinct).not.toHaveBeenCalled();
      expect(qcCoverage).not.toHaveBeenCalled();
    });

    it('moves the document to PENDING_DELIVERY, records the approver, then drafts the issue', async () => {
      queueSelects(
        lockedOutboundOrder(OutboundOrderStatus.PENDING_APPROVAL),
        lines(4),
        [
          {
            itemId,
            quantity: 4,
            ngQuantity: 1,
            orderItemId: 'order-item-1',
            unitId: 'unit-1',
          },
          {
            itemId: 'item-2',
            quantity: 2,
            ngQuantity: 0,
            orderItemId: 'order-item-2',
            unitId: 'unit-2',
          },
        ],
      );

      await service.approveOutboundOrder(outboundOrderId, userId);

      expect(tx.update).toHaveBeenCalledWith(outboundOrders);
      expect(updatedValues).toHaveBeenCalledWith({
        status: OutboundOrderStatus.PENDING_DELIVERY,
        approvedBy: userId,
        approvedAt: expect.any(Date) as Date,
      });
      expect(tx.update.mock.invocationCallOrder[0]).toBeLessThan(
        tx.insert.mock.invocationCallOrder[0],
      );
      expect(valuesOfInsert(inventoryIssues)).toEqual({
        code: 'PXK-2026-00001',
        issueType: InventoryIssueType.SALES,
        issueDate: expect.any(Date) as Date,
        outboundOrderId,
        createdBy: userId,
      });
      expect(valuesOfInsert(inventoryIssueItems)).toEqual([
        {
          issueId: 'issue-id',
          itemId,
          unitId: 'unit-1',
          quantity: 4,
          qualityStatus: StockQualityStatus.OK,
          orderItemId: 'order-item-1',
        },
        {
          issueId: 'issue-id',
          itemId,
          unitId: 'unit-1',
          quantity: 1,
          qualityStatus: StockQualityStatus.NG,
          orderItemId: 'order-item-1',
        },
        {
          issueId: 'issue-id',
          itemId: 'item-2',
          unitId: 'unit-2',
          quantity: 2,
          qualityStatus: StockQualityStatus.OK,
          orderItemId: 'order-item-2',
        },
      ]);
    });

    it('numbers the issue by the Vietnam year and dates it with the Vietnam day', async () => {
      // 20:00 UTC ngày 31/12 đã là 03:00 ngày 01/01 năm sau ở Việt Nam.
      vi.useFakeTimers({
        now: new Date('2026-12-31T20:00:00Z'),
        toFake: ['Date'],
      });
      queueSelects(
        lockedOutboundOrder(OutboundOrderStatus.PENDING_APPROVAL),
        lines(1),
        [],
      );

      await service.approveOutboundOrder(outboundOrderId, userId);

      expect(generateCode).toHaveBeenCalledWith(
        tx,
        DocumentType.INVENTORY_ISSUE,
        2027,
      );
      expect(
        (valuesOfInsert(inventoryIssues) as { issueDate: Date }).issueDate,
      ).toEqual(new Date('2027-01-01T00:00:00Z'));
    });
  });

  describe('rejectOutboundOrder', () => {
    const body = { reason: 'Sai số lượng' };

    it('rejects an unknown document with 404 E195', async () => {
      queueSelects([]);

      const error = await errorOf(
        service.rejectOutboundOrder(outboundOrderId, body, userId),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E195,
      });
      noWrites();
    });

    it.each([
      OutboundOrderStatus.DRAFT,
      OutboundOrderStatus.PENDING_DELIVERY,
      OutboundOrderStatus.REJECTED,
      OutboundOrderStatus.DELIVERED,
      OutboundOrderStatus.CANCELLED,
    ])('rejects a %s document with 409 E240', async (status) => {
      queueSelects(lockedOutboundOrder(status));

      const error = await errorOf(
        service.rejectOutboundOrder(outboundOrderId, body, userId),
      );

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E240,
      });
      noWrites();
    });

    it('moves the document to REJECTED with the reason and the rejecter, without touching stock or issues', async () => {
      queueSelects(lockedOutboundOrder(OutboundOrderStatus.PENDING_APPROVAL));

      await service.rejectOutboundOrder(outboundOrderId, body, userId);

      expect(updatedValues).toHaveBeenCalledWith({
        status: OutboundOrderStatus.REJECTED,
        rejectedBy: userId,
        rejectedAt: expect.any(Date) as Date,
        rejectionReason: 'Sai số lượng',
      });
      expect(tx.update).toHaveBeenCalledTimes(1);
      expect(tx.insert).not.toHaveBeenCalled();
      expect(lockBalances).not.toHaveBeenCalled();
    });
  });

  describe('updateOutboundOrderInvoice', () => {
    const body = { invoiceNo: 'HD-001', invoiceDate: new Date('2026-12-05') };

    it('rejects an unknown document with 404 E195', async () => {
      queueSelects([]);

      const error = await errorOf(
        service.updateOutboundOrderInvoice(outboundOrderId, body, userId),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E195,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it.each([
      OutboundOrderStatus.DRAFT,
      OutboundOrderStatus.PENDING_APPROVAL,
      OutboundOrderStatus.PENDING_DELIVERY,
      OutboundOrderStatus.REJECTED,
      OutboundOrderStatus.CANCELLED,
    ])('rejects a %s document with 409 E320', async (status) => {
      queueSelects(lockedOutboundOrder(status));

      const error = await errorOf(
        service.updateOutboundOrderInvoice(outboundOrderId, body, userId),
      );

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E320,
      });
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('marks a delivered document as ISSUED with the number, date and who saved it', async () => {
      queueSelects(lockedOutboundOrder(OutboundOrderStatus.DELIVERED));

      await service.updateOutboundOrderInvoice(outboundOrderId, body, userId);

      expect(tx.update).toHaveBeenCalledWith(outboundOrders);
      expect(updatedValues).toHaveBeenCalledWith({
        invoiceStatus: OutboundOrderInvoiceStatus.ISSUED,
        invoiceNo: 'HD-001',
        invoiceDate: new Date('2026-12-05'),
        invoicedBy: userId,
        invoicedAt: expect.any(Date) as Date,
      });
    });

    it('saves again over an already invoiced document', async () => {
      queueSelects([
        {
          id: outboundOrderId,
          status: OutboundOrderStatus.DELIVERED,
          invoiceStatus: OutboundOrderInvoiceStatus.ISSUED,
        },
      ]);

      await service.updateOutboundOrderInvoice(outboundOrderId, body, userId);

      expect(updatedValues).toHaveBeenCalledTimes(1);
    });
  });
});
