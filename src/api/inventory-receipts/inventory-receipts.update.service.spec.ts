import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock, type MockInstance } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  InventoryDocumentStatus,
  inventoryReceiptFiles,
  inventoryReceiptItems,
  inventoryReceipts,
  InventoryReceiptType,
  ItemType,
  PurchaseOrderStatus,
  ReceiptStockKind,
  SuppliedByParty,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import { IqcService } from '../iqc/iqc.service.js';
import { PaymentRequestsService } from '../payment-requests/payment-requests.service.js';
import { getReceivedQuantityByPurchaseOrderItemId } from '../purchase-orders/purchase-order-received-quantity.query.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { generateReceiptCode } from './inventory-receipts.write.js';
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
vi.mock('./inventory-receipts.write.js', async () => ({
  ...(await vi.importActual<object>('./inventory-receipts.write.js')),
  generateReceiptCode: vi.fn(),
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
const supplierId = 'supplier-id';
const baseUnitId = 'base-unit-id';
const purchaseOrderLineId = 'po-line-id';

const supplyItem = { id: 'item-1', unitId: baseUnitId, type: ItemType.SUPPLY };
const finishedGood = { id: 'item-fg', unitId: baseUnitId, type: ItemType.FG };

const purchaseOrderLine = (overrides: Record<string, unknown> = {}) => ({
  id: purchaseOrderLineId,
  purchaseOrderId: 'po-1',
  quotationUnit: null,
  itemId: supplyItem.id,
  supplierId,
  status: PurchaseOrderStatus.ORDERED,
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

describe('InventoryReceiptsService update, delete and files', () => {
  let service: InventoryReceiptsService;
  let mockDb: {
    query: Record<string, Record<string, Mock>>;
    select: Mock;
    transaction: Mock;
    delete: Mock;
  };
  let tx: {
    select: Mock;
    insert: Mock;
    update: Mock;
    delete: Mock;
  };
  let insertValues: Mock;
  let setValues: Mock;
  let linkFiles: Mock;
  let getReceipt: MockInstance;
  let writeOrder: string[];
  const receivedByLine = vi.mocked(getReceivedQuantityByPurchaseOrderItemId);

  const queueSelects = (...selectResults: unknown[]) => {
    for (const selectResult of selectResults) {
      mockDb.select.mockReturnValueOnce(chainable(selectResult));
    }
  };
  const insertedInto = (table: unknown) =>
    (tx.insert.mock.calls as unknown[][]).flatMap((call, position) =>
      call[0] === table
        ? [(insertValues.mock.calls[position] as unknown[])[0]]
        : [],
    );

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.useFakeTimers({
      now: new Date('2026-11-30T05:00:00Z'),
      toFake: ['Date'],
    });
    writeOrder = [];
    insertValues = vi.fn((): unknown => {
      writeOrder.push('insert');
      return chainable([{ id: receiptId }]);
    });
    setValues = vi.fn((): unknown => {
      writeOrder.push('update');
      return chainable(undefined);
    });
    tx = {
      select: vi.fn(),
      insert: vi.fn(() => ({ values: insertValues })),
      update: vi.fn(() => ({ set: setValues })),
      delete: vi.fn((): unknown => {
        writeOrder.push('delete');
        return chainable(undefined);
      }),
    };
    mockDb = {
      query: {
        items: { findMany: vi.fn().mockResolvedValue([supplyItem]) },
        inventoryReceipts: { findFirst: vi.fn() },
        purchaseOrderItems: { findMany: vi.fn().mockResolvedValue([]) },
      },
      select: vi.fn((): unknown => chainable([{ id: 'exists' }])),
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
      delete: vi.fn((): unknown => chainable([{ id: receiptId }])),
    };
    linkFiles = vi.fn().mockResolvedValue(undefined);
    vi.mocked(generateReceiptCode).mockResolvedValue('PNK-2026-0001');
    receivedByLine.mockResolvedValue(new Map());

    const moduleRef = await Test.createTestingModule({
      providers: [
        InventoryReceiptsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: { linkFiles } },
        { provide: InventoryPostingService, useValue: {} },
        { provide: IqcService, useValue: {} },
        { provide: PaymentRequestsService, useValue: {} },
        { provide: PdfRendererService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(InventoryReceiptsService);
    getReceipt = vi
      .spyOn(service, 'getInventoryReceipt')
      .mockResolvedValue({ id: receiptId } as never);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('updateInventoryReceipt', () => {
    const existingReceipt = (overrides: Record<string, unknown> = {}) => ({
      id: receiptId,
      status: InventoryDocumentStatus.DRAFT,
      receiptType: InventoryReceiptType.PURCHASE,
      receiptDate: new Date('2026-11-28T00:00:00Z'),
      reason: null,
      supplierId,
      partnerId: null,
      productionJobId: null,
      ...overrides,
    });
    const update = (body: unknown, stockKind = ReceiptStockKind.MATERIAL) =>
      service.updateInventoryReceipt(receiptId, body as never, stockKind);
    const updateBody = (overrides: Record<string, unknown> = {}) =>
      ({
        items: [{ itemId: 'item-1', quantity: 4 }],
        ...overrides,
      }) as never;

    beforeEach(() => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(
        existingReceipt(),
      );
      tx.select.mockReturnValue(chainable([existingReceipt()]));
    });

    it('writes nothing with 409 E098 when the receipt was confirmed before the lock was taken', async () => {
      tx.select.mockReturnValue(
        chainable([
          existingReceipt({ status: InventoryDocumentStatus.PENDING_RECEIPT }),
        ]),
      );

      expect(await errorOf(update(updateBody()))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E098,
      });
      expect(writeOrder).toEqual([]);
    });

    it('rejects an unknown receipt, or one of the other stock kind, with 404 E096', async () => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(undefined);

      expect(await errorOf(update(updateBody()))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E096,
      });
      expect(mockDb.query.items.findMany).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each([
      InventoryDocumentStatus.PENDING_RECEIPT,
      InventoryDocumentStatus.PENDING_IQC,
      InventoryDocumentStatus.IQC_COMPLETED,
      InventoryDocumentStatus.POSTED,
      InventoryDocumentStatus.CANCELLED,
    ])(
      'rejects editing a %s receipt with 409 E098 before any other check',
      async (status) => {
        mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(
          existingReceipt({ status }),
        );

        expect(await errorOf(update(updateBody()))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E098,
        });
        expect(mockDb.query.items.findMany).not.toHaveBeenCalled();
        expect(mockDb.transaction).not.toHaveBeenCalled();
      },
    );

    it('rewrites the header, deletes the old lines, then inserts the new ones, in one transaction', async () => {
      await update(updateBody({ note: 'Đổi ghi chú', requiresIqc: true }));

      expect(setValues).toHaveBeenCalledWith({
        note: 'Đổi ghi chú',
        requiresIqc: true,
        reason: null,
        suppliedBy: SuppliedByParty.PURCHASED,
      });
      expect(tx.update).toHaveBeenCalledWith(inventoryReceipts);
      expect(tx.delete).toHaveBeenCalledWith(inventoryReceiptItems);
      expect(insertedInto(inventoryReceiptItems)).toEqual([
        [
          expect.objectContaining({
            receiptId,
            itemId: 'item-1',
            unitId: baseUnitId,
            quantity: 4,
          }),
        ],
      ]);
      expect(writeOrder).toEqual(['update', 'delete', 'insert']);
      expect(getReceipt).toHaveBeenCalledWith(
        receiptId,
        ReceiptStockKind.MATERIAL,
      );
    });

    it('validates items against the effective receipt type, the stored one when the body has none', async () => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(
        existingReceipt({ receiptType: InventoryReceiptType.PRODUCTION }),
      );

      expect(await errorOf(update(updateBody()))).toMatchObject({
        errorCode: ErrorCode.E331,
      });
    });

    it('rejects an unknown item with 404 E100 and writes nothing', async () => {
      mockDb.query.items.findMany.mockResolvedValue([]);

      expect(await errorOf(update(updateBody()))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E100,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a new partner on a receipt that already has a supplier with 400 E253', async () => {
      expect(
        await errorOf(update(updateBody({ partnerId: 'partner-id' }))),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E253 });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('accepts PRODUCTION when the stored receipt already has a job', async () => {
      mockDb.query.items.findMany.mockResolvedValue([finishedGood]);
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(
        existingReceipt({ supplierId: null, productionJobId: 'job-id' }),
      );

      await update(
        updateBody({
          receiptType: InventoryReceiptType.PRODUCTION,
          items: [{ itemId: 'item-fg', quantity: 1 }],
        }),
        ReceiptStockKind.FINISHED_GOODS,
      );

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
    });

    describe('OTHER receipts use the stored values the body leaves out', () => {
      const storedOther = (overrides: Record<string, unknown> = {}) =>
        existingReceipt({
          receiptType: InventoryReceiptType.OTHER,
          supplierId: null,
          reason: 'Kiểm kê thừa',
          ...overrides,
        });

      it('keeps the stored reason when the body does not send one', async () => {
        mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(
          storedOther(),
        );

        await update(updateBody());

        expect(setValues).toHaveBeenCalledWith({
          reason: 'Kiểm kê thừa',
          suppliedBy: SuppliedByParty.PURCHASED,
        });
      });

      it('rejects clearing the reason with 400 E293', async () => {
        mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(
          storedOther(),
        );

        expect(await errorOf(update(updateBody({ reason: null })))).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E293,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      });

      it('rejects adding a supplier with 400 E294', async () => {
        mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(
          storedOther(),
        );

        expect(await errorOf(update(updateBody({ supplierId })))).toMatchObject(
          { errorCode: ErrorCode.E294 },
        );
      });

      it('rejects a stored job on an OTHER receipt with 400 E294', async () => {
        mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(
          storedOther({ productionJobId: 'job-id' }),
        );

        expect(await errorOf(update(updateBody()))).toMatchObject({
          errorCode: ErrorCode.E294,
        });
      });

      it('clears the stored reason when the receipt becomes PURCHASE', async () => {
        mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(
          storedOther({ supplierId }),
        );

        await update(
          updateBody({ receiptType: InventoryReceiptType.PURCHASE }),
        );

        expect(setValues).toHaveBeenCalledWith({
          receiptType: InventoryReceiptType.PURCHASE,
          reason: null,
          suppliedBy: SuppliedByParty.PURCHASED,
        });
      });
    });

    describe('receipt date', () => {
      it('does not check the date when it is unchanged, so an old draft can still be saved', async () => {
        mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(
          existingReceipt({ receiptDate: new Date('2026-10-01T00:00:00Z') }),
        );

        await update(
          updateBody({ receiptDate: new Date('2026-10-01T00:00:00Z') }),
        );

        expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      });

      it('rejects a changed date outside the window with 422 E335', async () => {
        expect(
          await errorOf(
            update(
              updateBody({ receiptDate: new Date('2026-11-01T00:00:00Z') }),
            ),
          ),
        ).toEqual({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errorCode: ErrorCode.E335,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      });

      it('accepts a changed date inside the window', async () => {
        await update(
          updateBody({ receiptDate: new Date('2026-11-29T00:00:00Z') }),
        );

        expect(setValues).toHaveBeenCalledWith(
          expect.objectContaining({
            receiptDate: new Date('2026-11-29T00:00:00Z'),
          }),
        );
      });
    });

    it('rejects a line of a purchase order of another supplier with 400 E342 and keeps the old lines', async () => {
      queueSelects([purchaseOrderLine({ supplierId: 'other-supplier' })]);

      expect(
        await errorOf(
          update(
            updateBody({
              items: [
                {
                  itemId: 'item-1',
                  quantity: 1,
                  purchaseOrderItemId: purchaseOrderLineId,
                },
              ],
            }),
          ),
        ),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E342 });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a line over the ordered quantity with 400 E154 and keeps the old lines', async () => {
      queueSelects([purchaseOrderLine()]);
      mockDb.query.purchaseOrderItems.findMany.mockResolvedValue([
        { id: purchaseOrderLineId, quantity: 10 },
      ]);
      receivedByLine.mockResolvedValue(new Map([[purchaseOrderLineId, 7]]));

      expect(
        await errorOf(
          update(
            updateBody({
              items: [
                {
                  itemId: 'item-1',
                  quantity: 4,
                  purchaseOrderItemId: purchaseOrderLineId,
                },
              ],
            }),
          ),
        ),
      ).toEqual({ status: HttpStatus.BAD_REQUEST, errorCode: ErrorCode.E154 });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });
  });

  describe('deleteInventoryReceipt', () => {
    beforeEach(() => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue({
        id: receiptId,
        status: InventoryDocumentStatus.DRAFT,
      });
    });

    it('hard-deletes a DRAFT receipt by id', async () => {
      await service.deleteInventoryReceipt(
        receiptId,
        ReceiptStockKind.MATERIAL,
      );

      expect(mockDb.delete).toHaveBeenCalledTimes(1);
      expect(mockDb.delete).toHaveBeenCalledWith(inventoryReceipts);
    });

    it('rejects with 409 E098 when the receipt stopped being a draft before the delete', async () => {
      mockDb.delete.mockReturnValue(chainable([]));

      expect(
        await errorOf(
          service.deleteInventoryReceipt(receiptId, ReceiptStockKind.MATERIAL),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E098 });
    });

    it('rejects an unknown receipt with 404 E096', async () => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue(undefined);

      expect(
        await errorOf(
          service.deleteInventoryReceipt(receiptId, ReceiptStockKind.MATERIAL),
        ),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E096 });
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it.each([
      InventoryDocumentStatus.PENDING_RECEIPT,
      InventoryDocumentStatus.PENDING_IQC,
      InventoryDocumentStatus.IQC_COMPLETED,
      InventoryDocumentStatus.POSTED,
      InventoryDocumentStatus.CANCELLED,
    ])('rejects deleting a %s receipt with 409 E098', async (status) => {
      mockDb.query.inventoryReceipts.findFirst.mockResolvedValue({
        id: receiptId,
        status,
      });

      expect(
        await errorOf(
          service.deleteInventoryReceipt(receiptId, ReceiptStockKind.MATERIAL),
        ),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E098 });
      expect(mockDb.delete).not.toHaveBeenCalled();
    });
  });
  describe('updateInventoryReceiptFiles', () => {
    const replaceFiles = (fileIds: string[]) =>
      service.updateInventoryReceiptFiles(
        receiptId,
        { fileIds },
        ReceiptStockKind.MATERIAL,
      );
    const lockReceipt = (status: InventoryDocumentStatus | null) =>
      tx.select.mockReturnValue(
        chainable(status ? [{ id: receiptId, status }] : []),
      );

    it('links the distinct files before opening the transaction', async () => {
      lockReceipt(InventoryDocumentStatus.DRAFT);

      await replaceFiles(['file-1', 'file-2', 'file-1']);

      expect(linkFiles).toHaveBeenCalledWith(['file-1', 'file-2']);
      expect(linkFiles.mock.invocationCallOrder[0]).toBeLessThan(
        mockDb.transaction.mock.invocationCallOrder[0],
      );
    });

    it('stops before the transaction when a file cannot be linked', async () => {
      linkFiles.mockRejectedValue(
        new AppException(ErrorCode.E042, HttpStatus.NOT_FOUND),
      );

      expect(await errorOf(replaceFiles(['missing-file']))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E042,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects an unknown receipt with 404 E096 and changes nothing', async () => {
      lockReceipt(null);

      expect(await errorOf(replaceFiles(['file-1']))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E096,
      });
      expect(tx.delete).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('rejects a CANCELLED receipt with 409 E098 and changes nothing', async () => {
      lockReceipt(InventoryDocumentStatus.CANCELLED);

      expect(await errorOf(replaceFiles(['file-1']))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E098,
      });
      expect(tx.delete).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it.each([
      InventoryDocumentStatus.DRAFT,
      InventoryDocumentStatus.PENDING_RECEIPT,
      InventoryDocumentStatus.PENDING_IQC,
      InventoryDocumentStatus.IQC_COMPLETED,
      InventoryDocumentStatus.POSTED,
    ])('still attaches files to a %s receipt', async (status) => {
      lockReceipt(status);

      await replaceFiles(['file-1']);

      expect(tx.delete).toHaveBeenCalledWith(inventoryReceiptFiles);
      expect(insertedInto(inventoryReceiptFiles)).toEqual([
        [{ receiptId, fileId: 'file-1' }],
      ]);
    });

    it('only removes files, without inserting, when the new list is empty', async () => {
      lockReceipt(InventoryDocumentStatus.POSTED);

      await replaceFiles([]);

      expect(tx.delete).toHaveBeenCalledWith(inventoryReceiptFiles);
      expect(tx.insert).not.toHaveBeenCalled();
    });
  });
});
