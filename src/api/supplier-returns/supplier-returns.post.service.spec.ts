// Nạp `ItemRefResDto` trước để tránh vòng import giữa các DTO của item.
import '../items/dto/item-ref.res.dto';
import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import {
  InventoryDocumentStatus,
  InventoryReferenceType,
  InventoryTransactionType,
  supplierReturnFiles,
  supplierReturns,
} from '../../database/schemas';
import { AppException } from '../../exceptions/app.exception';
import { chainable, chainableMock } from '../../test-utils/chainable-mock';
import { FilesService } from '../files/files.service';
import { InventoryPostingService } from '../inventory/inventory-posting.service';
import { completeIqcAfterSupplierReturn } from '../iqc/iqc.write';
import { recomputeOutsourcingOrderStatus } from '../outsourcing-orders/outsourcing-orders.query';
import { recomputeOutsourcedOperationProgress } from '../production-jobs/production-jobs.query';
import { SupplierReturnsService } from './supplier-returns.service';

jest.mock('../iqc/iqc.write', () => ({
  ...jest.requireActual<object>('../iqc/iqc.write'),
  completeIqcAfterSupplierReturn: jest.fn(),
}));
jest.mock('../outsourcing-orders/outsourcing-orders.query', () => ({
  ...jest.requireActual<object>(
    '../outsourcing-orders/outsourcing-orders.query',
  ),
  recomputeOutsourcingOrderStatus: jest.fn(),
}));
jest.mock('../production-jobs/production-jobs.query', () => ({
  ...jest.requireActual<object>('../production-jobs/production-jobs.query'),
  recomputeOutsourcedOperationProgress: jest.fn(),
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
  let postDocument: jest.Mock;
  let linkFiles: jest.Mock;
  let findReceipt: jest.Mock;
  let setValues: jest.Mock;
  let insertValues: jest.Mock;
  let tx: {
    select: jest.Mock;
    update: jest.Mock;
    insert: jest.Mock;
    query: { inventoryReceipts: { findFirst: jest.Mock } };
  };
  let mockDb: { transaction: jest.Mock };

  // Lượt `tx.select` đầu là khoá phiếu; lượt sau (nếu có) là dòng đơn gia công nguồn.
  const queueSelects = (...selectResults: unknown[][]) => {
    tx.select.mockReset();
    tx.select.mockReturnValue(chainable([]));
    for (const selectResult of selectResults) {
      tx.select.mockReturnValueOnce(chainable(selectResult));
    }
  };
  const post = (reqDto: Record<string, unknown> = {}) =>
    service.postSupplierReturn(supplierReturnId, reqDto, userId);

  beforeEach(async () => {
    jest.clearAllMocks();
    postDocument = jest.fn().mockResolvedValue(undefined);
    linkFiles = jest.fn().mockResolvedValue(undefined);
    findReceipt = jest.fn();
    setValues = chainableMock(undefined);
    insertValues = chainableMock(undefined);
    tx = {
      select: jest.fn(),
      update: jest.fn(() => ({ set: setValues })),
      insert: jest.fn(() => ({ values: insertValues })),
      query: { inventoryReceipts: { findFirst: findReceipt } },
    };
    queueSelects([draftReturn()]);
    mockDb = {
      transaction: jest.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        SupplierReturnsService,
        { provide: DRIZZLE, useValue: mockDb },
        { provide: InventoryPostingService, useValue: { postDocument } },
        { provide: FilesService, useValue: { linkFiles } },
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

    it('stops with the ledger error and leaves the return DRAFT when stock is short', async () => {
      postDocument.mockRejectedValue(
        new AppException(ErrorCode.E106, HttpStatus.CONFLICT),
      );
      queueSelects([draftReturn({ qualityInspectionId: inspectionId })]);

      expect(await errorOf(post({ fileIds: ['file-1'] }))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E106,
      });
      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
      expect(completeIqcAfterSupplierReturn).not.toHaveBeenCalled();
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
        (completeIqcAfterSupplierReturn as jest.Mock).mock
          .invocationCallOrder[0],
      );
    });

    it('does not complete any IQC for a return without an inspection', async () => {
      await post();

      expect(completeIqcAfterSupplierReturn).not.toHaveBeenCalled();
    });

    it('lets the IQC state error through so the whole post rolls back', async () => {
      queueSelects([draftReturn({ qualityInspectionId: inspectionId })]);
      (completeIqcAfterSupplierReturn as jest.Mock).mockRejectedValue(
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

    it('recomputes each affected OS-OUT once and each operation progress once', async () => {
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

      expect((recomputeOutsourcingOrderStatus as jest.Mock).mock.calls).toEqual(
        [
          [tx, 'os-order-1'],
          [tx, 'os-order-2'],
        ],
      );
      expect(
        (recomputeOutsourcedOperationProgress as jest.Mock).mock.calls,
      ).toEqual([
        [tx, 'op-1'],
        [tx, 'op-2'],
      ]);
    });

    it('skips the operation progress for an operation that was hard-deleted', async () => {
      queueSelects(
        [osReturn],
        [{ outsourcingOrderId: 'os-order-1', productionJobOperationId: null }],
      );

      await post();

      expect(recomputeOutsourcingOrderStatus).toHaveBeenCalledWith(
        tx,
        'os-order-1',
      );
      expect(recomputeOutsourcedOperationProgress).not.toHaveBeenCalled();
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
        (recomputeOutsourcingOrderStatus as jest.Mock).mock
          .invocationCallOrder[0],
      );
    });

    it('recomputes nothing for a return that does not come from an OS-IN', async () => {
      await post();

      expect(tx.select).toHaveBeenCalledTimes(1);
      expect(recomputeOutsourcingOrderStatus).not.toHaveBeenCalled();
      expect(recomputeOutsourcedOperationProgress).not.toHaveBeenCalled();
    });
  });
});
