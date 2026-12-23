import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  InventoryDocumentStatus,
  InventoryReferenceType,
  InventoryTransactionType,
  supplierReturnFiles,
  supplierReturns,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { completeIqcAfterSupplierReturn } from '../iqc/iqc.write.js';
import { recomputeOutsourcingOrderStatus } from '../outsourcing-orders/outsourcing-orders.query.js';
import { syncOutsourcedOperations } from '../production-jobs/production-job-outsourced-operations.js';
import { PaymentRequestItemsService } from '../payment-requests/payment-request-items.service.js';
import { SupplierReturnsService } from './supplier-returns.service.js';

vi.mock('../purchase-orders/purchase-order-lock.js', () => ({
  lockPurchaseOrders: vi.fn(),
}));

vi.mock('../iqc/iqc.write.js', async () => ({
  ...(await vi.importActual<object>('../iqc/iqc.write.js')),
  completeIqcAfterSupplierReturn: vi.fn(),
}));
vi.mock('../outsourcing-orders/outsourcing-orders.query.js', async () => ({
  ...(await vi.importActual<object>(
    '../outsourcing-orders/outsourcing-orders.query.js',
  )),
  recomputeOutsourcingOrderStatus: vi.fn(),
}));
vi.mock('../production-jobs/production-job-outsourced-operations.js', () => ({
  syncOutsourcedOperations: vi.fn(),
}));

const supplierReturnId = 'supplier-return-id';
const userId = 'user-id';
const itemId = 'item-id';
const returnDate = new Date('2026-11-25T00:00:00Z');
const inspectionId = 'inspection-id';
const receiptId = 'receipt-id';
const receiptItemId = 'os-receipt-item-id';

const draftReturn = (overrides: Record<string, unknown> = {}) => ({
  id: supplierReturnId,
  status: InventoryDocumentStatus.DRAFT,
  itemId,
  quantity: 8,
  returnDate,
  inventoryReceiptId: null as string | null,
  outsourcingReceiptId: null as string | null,
  outsourcingReceiptItemId: null as string | null,
  qualityInspectionId: null as string | null,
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

describe('SupplierReturnsService postSupplierReturn', () => {
  let service: SupplierReturnsService;
  let postDocument: Mock;
  let linkFiles: Mock;
  let absorbReceiptLineDecrease: Mock;
  let findReceipt: Mock;
  let setValues: Mock;
  let insertValues: Mock;
  let tx: {
    select: Mock;
    update: Mock;
    insert: Mock;
    query: { inventoryReceipts: { findFirst: Mock } };
  };
  let mockDb: { transaction: Mock };

  const queueSelects = (...selectResults: unknown[][]) => {
    tx.select.mockReset();
    tx.select.mockReturnValue(chainable([]));
    tx.select.mockReturnValueOnce(chainable([]));
    for (const selectResult of selectResults) {
      tx.select.mockReturnValueOnce(chainable(selectResult));
    }
  };
  const post = (body: Record<string, unknown> = {}) =>
    service.postSupplierReturn(supplierReturnId, body, userId);

  beforeEach(async () => {
    vi.clearAllMocks();
    postDocument = vi.fn().mockResolvedValue(undefined);
    linkFiles = vi.fn().mockResolvedValue(undefined);
    absorbReceiptLineDecrease = vi.fn().mockResolvedValue(undefined);
    findReceipt = vi.fn();
    setValues = chainableMock(undefined);
    insertValues = chainableMock(undefined);
    tx = {
      select: vi.fn(),
      update: vi.fn(() => ({ set: setValues })),
      insert: vi.fn(() => ({ values: insertValues })),
      query: { inventoryReceipts: { findFirst: findReceipt } },
    };
    queueSelects([draftReturn()]);
    mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        SupplierReturnsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: InventoryPostingService, useValue: { postDocument } },
        { provide: FilesService, useValue: { linkFiles } },
        {
          provide: PaymentRequestItemsService,
          useValue: { absorbReceiptLineDecrease },
        },
      ],
    }).compile();
    service = moduleRef.get(SupplierReturnsService);
  });

  describe('checks', () => {
    it('rejects an unknown supplier return with 404 E137 and writes nothing', async () => {
      queueSelects([]);

      expect(await errorOf(post())).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E137,
      });
      expect(postDocument).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
      expect(completeIqcAfterSupplierReturn).not.toHaveBeenCalled();
    });

    it.each([
      InventoryDocumentStatus.POSTED,
      InventoryDocumentStatus.CANCELLED,
    ])('rejects posting a %s return with 409 E098', async (status) => {
      queueSelects([draftReturn({ status })]);

      expect(await errorOf(post({ fileIds: ['file-1'] }))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E098,
      });
      expect(postDocument).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
      expect(completeIqcAfterSupplierReturn).not.toHaveBeenCalled();
    });
  });

  describe('stock', () => {
    it('issues the returned quantity as a negative ISSUE line on the return date for a manual return', async () => {
      await post();

      expect(postDocument).toHaveBeenCalledWith(tx, {
        referenceType: InventoryReferenceType.SUPPLIER_RETURN,
        referenceId: supplierReturnId,
        transactionDate: returnDate,
        createdBy: userId,
        lines: [
          {
            itemId,
            signedQuantity: -8,
            type: InventoryTransactionType.ISSUE,
          },
        ],
      });
      expect(findReceipt).not.toHaveBeenCalled();
    });

    it('issues stock when the source receipt is already POSTED', async () => {
      queueSelects([draftReturn({ inventoryReceiptId: receiptId })]);
      findReceipt.mockResolvedValue({ status: InventoryDocumentStatus.POSTED });

      await post();

      expect(postDocument).toHaveBeenCalledTimes(1);
    });

    it.each([
      'PENDING_RECEIPT',
      'PENDING_IQC',
      'IQC_COMPLETED',
      InventoryDocumentStatus.CANCELLED,
    ])(
      'skips the stock line when the source receipt is still %s',
      async (receiptStatus) => {
        queueSelects([draftReturn({ inventoryReceiptId: receiptId })]);
        findReceipt.mockResolvedValue({ status: receiptStatus });

        await post();

        expect(postDocument).not.toHaveBeenCalled();
        expect(setValues.mock.calls[0]).toEqual([
          expect.objectContaining({ status: InventoryDocumentStatus.POSTED }),
        ]);
      },
    );

    it('skips the stock line when the source receipt no longer exists', async () => {
      queueSelects([draftReturn({ inventoryReceiptId: receiptId })]);
      findReceipt.mockResolvedValue(undefined);

      await post();

      expect(postDocument).not.toHaveBeenCalled();
    });

    it('never touches stock for a return born from an OS-IN, even with a receipt id', async () => {
      queueSelects(
        [
          draftReturn({
            itemId: null,
            outsourcingReceiptId: 'os-receipt-id',
            outsourcingReceiptItemId: receiptItemId,
            inventoryReceiptId: receiptId,
          }),
        ],
        [],
      );

      await post();

      expect(postDocument).not.toHaveBeenCalled();
      expect(findReceipt).not.toHaveBeenCalled();
    });

    it('fails the whole transaction with the ledger error when stock is short', async () => {
      postDocument.mockRejectedValue(
        new AppException(ErrorCode.E106, HttpStatus.CONFLICT),
      );
      queueSelects([draftReturn({ qualityInspectionId: inspectionId })]);

      expect(await errorOf(post({ fileIds: ['file-1'] }))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E106,
      });
      expect(tx.insert).not.toHaveBeenCalled();
      expect(completeIqcAfterSupplierReturn).not.toHaveBeenCalled();
    });

    it('locks the purchase order through its payment requests before the stock balance', async () => {
      queueSelects([
        draftReturn({ inventoryReceiptItemId: 'receipt-item-id' }),
      ]);

      await post();

      expect(postDocument).toHaveBeenCalledTimes(1);
      expect(
        absorbReceiptLineDecrease.mock.invocationCallOrder[0],
      ).toBeLessThan(postDocument.mock.invocationCallOrder[0]);
    });
  });

  describe('state change and evidence', () => {
    it('marks the return POSTED with poster, time and the post note', async () => {
      await post({ note: 'Đã giao xe NCC' });

      expect(tx.update).toHaveBeenCalledWith(supplierReturns);
      expect(setValues.mock.calls).toEqual([
        [
          {
            status: InventoryDocumentStatus.POSTED,
            postedBy: userId,
            postedAt: expect.any(Date) as unknown,
            postNote: 'Đã giao xe NCC',
          },
        ],
      ]);
    });

    it('stores a missing note as null', async () => {
      await post();

      expect(setValues.mock.calls[0]).toEqual([
        expect.objectContaining({ postNote: null }),
      ]);
    });

    it('links the evidence files before the transaction and attaches each one to the return', async () => {
      await post({ fileIds: ['file-1', 'file-2'] });

      expect(linkFiles).toHaveBeenCalledWith(['file-1', 'file-2']);
      expect(linkFiles.mock.invocationCallOrder[0]).toBeLessThan(
        mockDb.transaction.mock.invocationCallOrder[0],
      );
      expect(tx.insert).toHaveBeenCalledWith(supplierReturnFiles);
      expect(insertValues.mock.calls).toEqual([
        [
          [
            { supplierReturnId, fileId: 'file-1' },
            { supplierReturnId, fileId: 'file-2' },
          ],
        ],
      ]);
    });

    it.each([[undefined], [[]]])(
      'links and attaches no file when fileIds is %j',
      async (fileIds) => {
        await post({ fileIds });

        expect(linkFiles).not.toHaveBeenCalled();
        expect(tx.insert).not.toHaveBeenCalled();
      },
    );

    it.todo(
      'postSupplierReturn kỳ vọng không liên kết file khi phiếu không post được, thực tế linkFiles chạy trước transaction nên file đã bị đánh dấu dùng dù trả E137/E098',
    );
  });

  describe('linked IQC', () => {
    it('completes the linked IQC in the same transaction, after the stock line', async () => {
      queueSelects([draftReturn({ qualityInspectionId: inspectionId })]);

      await post();

      expect(completeIqcAfterSupplierReturn).toHaveBeenCalledWith(
        tx,
        inspectionId,
        userId,
      );
      expect(postDocument.mock.invocationCallOrder[0]).toBeLessThan(
        (completeIqcAfterSupplierReturn as Mock).mock.invocationCallOrder[0],
      );
    });

    it('does not complete any IQC for a return without an inspection', async () => {
      await post();

      expect(completeIqcAfterSupplierReturn).not.toHaveBeenCalled();
    });

    it('lets the IQC state error through so the whole post rolls back', async () => {
      queueSelects([draftReturn({ qualityInspectionId: inspectionId })]);
      (completeIqcAfterSupplierReturn as Mock).mockRejectedValue(
        new AppException(ErrorCode.E164, HttpStatus.CONFLICT),
      );

      expect(await errorOf(post())).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E164,
      });
    });
  });

  describe('outsourcing impact', () => {
    const osReturn = draftReturn({
      itemId: null,
      outsourcingReceiptId: 'os-receipt-id',
      outsourcingReceiptItemId: receiptItemId,
    });

    it('recomputes each affected OS-OUT once and hands over the affected operations', async () => {
      queueSelects(
        [osReturn],
        [
          {
            outsourcingOrderId: 'os-order-1',
            productionJobOperationId: 'op-1',
          },
          {
            outsourcingOrderId: 'os-order-1',
            productionJobOperationId: 'op-1',
          },
          {
            outsourcingOrderId: 'os-order-2',
            productionJobOperationId: 'op-2',
          },
        ],
      );

      await post();

      expect((recomputeOutsourcingOrderStatus as Mock).mock.calls).toEqual([
        [tx, 'os-order-1'],
        [tx, 'os-order-2'],
      ]);
      expect((syncOutsourcedOperations as Mock).mock.calls).toEqual([
        [tx, ['op-1', 'op-1', 'op-2'], userId],
      ]);
    });

    it('recomputes only after the return is marked POSTED', async () => {
      queueSelects(
        [osReturn],
        [
          {
            outsourcingOrderId: 'os-order-1',
            productionJobOperationId: 'op-1',
          },
        ],
      );

      await post();

      expect(setValues.mock.invocationCallOrder[0]).toBeLessThan(
        (recomputeOutsourcingOrderStatus as Mock).mock.invocationCallOrder[0],
      );
    });

    it('recomputes nothing for a return that does not come from an OS-IN', async () => {
      await post();

      expect(tx.select).toHaveBeenCalledTimes(2);
      expect(recomputeOutsourcingOrderStatus).not.toHaveBeenCalled();
      expect(syncOutsourcedOperations).not.toHaveBeenCalled();
    });
  });
});
