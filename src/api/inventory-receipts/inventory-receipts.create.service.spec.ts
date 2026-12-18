import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock, type MockInstance } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  InventoryDocumentStatus,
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
import { getReceivedQuantityByPurchaseOrderItemId } from '../purchase-orders/purchase-orders.query.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { generateReceiptCode } from './inventory-receipts.write.js';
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
vi.mock('./inventory-receipts.write.js', async () => ({
  ...(await vi.importActual<object>('./inventory-receipts.write.js')),
  generateReceiptCode: vi.fn(),
}));
vi.mock('../purchase-orders/purchase-orders.query.js', async () => ({
  ...(await vi.importActual<object>(
    '../purchase-orders/purchase-orders.query.js',
  )),
  getReceivedQuantityByPurchaseOrderItemId: vi.fn(),
}));

const receiptId = 'receipt-id';
const userId = 'user-id';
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

const purchaseBody = (overrides: Record<string, unknown> = {}) =>
  ({
    receiptType: InventoryReceiptType.PURCHASE,
    receiptDate: new Date('2026-11-28T00:00:00Z'),
    supplierId,
    items: [{ itemId: 'item-1', quantity: 5 }],
    ...overrides,
  }) as never;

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

describe('InventoryReceiptsService create', () => {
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

  // Các `db.select` theo thứ tự service gọi (tham chiếu tồn tại, rồi dòng đơn mua).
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
      delete: vi.fn((): unknown => chainable(undefined)),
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

  describe('createInventoryReceipt', () => {
    const create = (body: unknown, stockKind = ReceiptStockKind.MATERIAL) =>
      service.createInventoryReceipt(body as never, userId, stockKind);

    describe('happy path', () => {
      it('inserts a DRAFT-by-default receipt with a generated code and the caller as creator', async () => {
        const body = purchaseBody({ note: 'Giao sáng' });

        await create(body);

        expect(generateReceiptCode).toHaveBeenCalledWith(
          tx,
          new Date('2026-11-28T00:00:00Z'),
        );
        expect(insertedInto(inventoryReceipts)).toEqual([
          {
            receiptType: InventoryReceiptType.PURCHASE,
            receiptDate: new Date('2026-11-28T00:00:00Z'),
            supplierId,
            note: 'Giao sáng',
            reason: null,
            suppliedBy: SuppliedByParty.PURCHASED,
            stockKind: ReceiptStockKind.MATERIAL,
            code: 'PNK-2026-0001',
            createdBy: userId,
          },
        ]);
      });

      it('writes the lines with the new receipt id and the base unit of the item by default', async () => {
        mockDb.query.items.findMany.mockResolvedValue([
          supplyItem,
          { id: 'item-2', unitId: 'other-base-unit', type: ItemType.SUPPLY },
        ]);

        await create(
          purchaseBody({
            items: [
              { itemId: 'item-1', quantity: 5 },
              { itemId: 'item-2', quantity: 2, unitId: 'chosen-unit-id' },
            ],
          }),
        );

        expect(insertedInto(inventoryReceiptItems)).toEqual([
          [
            expect.objectContaining({
              receiptId,
              itemId: 'item-1',
              unitId: baseUnitId,
              quantity: 5,
            }),
            expect.objectContaining({
              receiptId,
              itemId: 'item-2',
              unitId: 'chosen-unit-id',
              quantity: 2,
            }),
          ],
        ]);
      });

      it('returns the receipt re-read in the same stock kind', async () => {
        const detail = await create(purchaseBody());

        expect(detail).toEqual({ id: receiptId });
        expect(getReceipt).toHaveBeenCalledWith(
          receiptId,
          ReceiptStockKind.MATERIAL,
        );
      });

      it('creates a finished-goods receipt for FG items', async () => {
        mockDb.query.items.findMany.mockResolvedValue([finishedGood]);

        await create(
          {
            receiptType: InventoryReceiptType.OTHER,
            receiptDate: new Date('2026-11-30T00:00:00Z'),
            reason: 'Kiểm kê thừa',
            items: [{ itemId: 'item-fg', quantity: 3 }],
          },
          ReceiptStockKind.FINISHED_GOODS,
        );

        expect(insertedInto(inventoryReceipts)).toEqual([
          expect.objectContaining({
            stockKind: ReceiptStockKind.FINISHED_GOODS,
            reason: 'Kiểm kê thừa',
          }),
        ]);
        expect(getReceipt).toHaveBeenCalledWith(
          receiptId,
          ReceiptStockKind.FINISHED_GOODS,
        );
      });
    });

    describe('reason', () => {
      it('drops the reason of a PURCHASE receipt', async () => {
        await create(purchaseBody({ reason: 'không dùng' }));

        expect(insertedInto(inventoryReceipts)).toEqual([
          expect.objectContaining({ reason: null }),
        ]);
      });

      it('keeps the trimmed reason of a RETURN receipt', async () => {
        await create(
          purchaseBody({
            receiptType: InventoryReceiptType.RETURN,
            supplierId: undefined,
            partnerId: 'partner-id',
            reason: '  Khách trả lại  ',
          }),
        );

        expect(insertedInto(inventoryReceipts)).toEqual([
          expect.objectContaining({ reason: 'Khách trả lại' }),
        ]);
      });
    });

    describe('items', () => {
      it('rejects an unknown or deleted item with 404 E100 and writes nothing', async () => {
        mockDb.query.items.findMany.mockResolvedValue([]);

        expect(await errorOf(create(purchaseBody()))).toEqual({
          status: HttpStatus.NOT_FOUND,
          errorCode: ErrorCode.E100,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      });

      it('rejects a finished good in a material receipt with 400 E331', async () => {
        mockDb.query.items.findMany.mockResolvedValue([finishedGood]);

        expect(
          await errorOf(
            create(
              purchaseBody({ items: [{ itemId: 'item-fg', quantity: 1 }] }),
            ),
          ),
        ).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E331,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      });

      it('rejects a material item in a finished-goods receipt with 400 E331', async () => {
        expect(
          await errorOf(
            create(
              {
                receiptType: InventoryReceiptType.OTHER,
                receiptDate: new Date('2026-11-30T00:00:00Z'),
                reason: 'x',
                items: [{ itemId: 'item-1', quantity: 1 }],
              },
              ReceiptStockKind.FINISHED_GOODS,
            ),
          ),
        ).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E331,
        });
      });

      it('rejects a hand-made PRODUCTION receipt in the material stock with 400 E331', async () => {
        expect(
          await errorOf(
            create(
              purchaseBody({
                receiptType: InventoryReceiptType.PRODUCTION,
                productionJobId: 'job-id',
              }),
            ),
          ),
        ).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E331,
        });
      });

      it('checks the item type before the references', async () => {
        mockDb.query.items.findMany.mockResolvedValue([finishedGood]);
        queueSelects([]);

        expect(
          await errorOf(
            create(
              purchaseBody({
                items: [{ itemId: 'item-fg', quantity: 1 }],
                supplierId: 'missing-supplier',
              }),
            ),
          ),
        ).toMatchObject({ errorCode: ErrorCode.E331 });
      });
    });

    describe('references', () => {
      it.each([
        ['supplier', { supplierId: 'missing' }],
        ['partner', { supplierId: undefined, partnerId: 'missing' }],
        ['purchase request', { purchaseRequestId: 'missing' }],
        ['production order', { productionOrderId: 'missing' }],
        ['production job', { productionJobId: 'missing' }],
      ])(
        'rejects a missing %s with 400 E107 and writes nothing',
        async (_, overrides) => {
          mockDb.select.mockReturnValue(chainable([]));

          expect(await errorOf(create(purchaseBody(overrides)))).toEqual({
            status: HttpStatus.BAD_REQUEST,
            errorCode: ErrorCode.E107,
          });
          expect(mockDb.transaction).not.toHaveBeenCalled();
        },
      );

      it('reports a missing reference before the supplier/partner conflict', async () => {
        mockDb.select.mockReturnValue(chainable([]));

        expect(
          await errorOf(create(purchaseBody({ partnerId: 'partner-id' }))),
        ).toMatchObject({ errorCode: ErrorCode.E107 });
      });

      it('rejects a receipt with both a supplier and a partner with 400 E253', async () => {
        expect(
          await errorOf(create(purchaseBody({ partnerId: 'partner-id' }))),
        ).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E253,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      });

      it('rejects a PRODUCTION receipt without a job with 400 E179', async () => {
        mockDb.query.items.findMany.mockResolvedValue([finishedGood]);

        expect(
          await errorOf(
            create(
              {
                receiptType: InventoryReceiptType.PRODUCTION,
                receiptDate: new Date('2026-11-30T00:00:00Z'),
                items: [{ itemId: 'item-fg', quantity: 1 }],
              },
              ReceiptStockKind.FINISHED_GOODS,
            ),
          ),
        ).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E179,
        });
      });
    });

    describe('purchase order lines', () => {
      const withPurchaseOrderLine = (quantity = 5, extra = {}) =>
        purchaseBody({
          items: [
            {
              itemId: 'item-1',
              quantity,
              purchaseOrderItemId: purchaseOrderLineId,
              ...extra,
            },
          ],
        });

      it('rejects an unknown purchase order line with 404 E123', async () => {
        // Thứ tự select: NCC tồn tại, rồi dòng đơn mua (không thấy dòng nào).
        queueSelects([{ id: supplierId }], []);

        expect(await errorOf(create(withPurchaseOrderLine()))).toEqual({
          status: HttpStatus.NOT_FOUND,
          errorCode: ErrorCode.E123,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      });

      it.each([
        PurchaseOrderStatus.PENDING_CONFIRMATION,
        PurchaseOrderStatus.CANCELLED,
      ])(
        'rejects a line of a %s purchase order with 400 E145',
        async (status) => {
          queueSelects([{ id: supplierId }], [purchaseOrderLine({ status })]);

          expect(await errorOf(create(withPurchaseOrderLine()))).toEqual({
            status: HttpStatus.BAD_REQUEST,
            errorCode: ErrorCode.E145,
          });
        },
      );

      it('rejects a purchase order of another supplier than the receipt with 400 E342', async () => {
        queueSelects(
          [{ id: supplierId }],
          [purchaseOrderLine({ supplierId: 'other-supplier' })],
        );

        expect(
          await errorOf(
            create(
              purchaseBody({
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
        ).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E342,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      });

      it('rejects a line whose item differs from the purchase order line with 400 E343', async () => {
        queueSelects(
          [{ id: supplierId }],
          [purchaseOrderLine({ itemId: 'other-item' })],
        );

        expect(
          await errorOf(
            create(
              purchaseBody({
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
        ).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E343,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      });

      it('rejects lines of purchase orders from different suppliers with 400 E334', async () => {
        queueSelects(
          [{ id: supplierId }],
          [
            purchaseOrderLine(),
            purchaseOrderLine({
              id: 'po-line-2',
              supplierId: 'other-supplier',
            }),
          ],
        );

        expect(
          await errorOf(
            create(
              purchaseBody({
                items: [
                  {
                    itemId: 'item-1',
                    quantity: 1,
                    purchaseOrderItemId: purchaseOrderLineId,
                  },
                  {
                    itemId: 'item-1',
                    quantity: 1,
                    purchaseOrderItemId: 'po-line-2',
                  },
                ],
              }),
            ),
          ),
        ).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E334,
        });
      });

      it('requires the quotation quantity of a line with a quotation unit with 422 E315', async () => {
        queueSelects(
          [{ id: supplierId }],
          [purchaseOrderLine({ quotationUnit: 'cuộn' })],
        );

        expect(await errorOf(create(withPurchaseOrderLine()))).toEqual({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errorCode: ErrorCode.E315,
        });
      });

      it('keeps the quotation quantity only on lines whose purchase order line has a quotation unit', async () => {
        queueSelects(
          [{ id: supplierId }],
          [
            purchaseOrderLine({ quotationUnit: 'cuộn' }),
            purchaseOrderLine({ id: 'po-line-2' }),
          ],
        );
        mockDb.query.purchaseOrderItems.findMany.mockResolvedValue([
          { id: purchaseOrderLineId, quantity: 100 },
          { id: 'po-line-2', quantity: 100 },
        ]);

        await create(
          purchaseBody({
            items: [
              {
                itemId: 'item-1',
                quantity: 5,
                quotationQuantity: 2,
                purchaseOrderItemId: purchaseOrderLineId,
              },
              {
                itemId: 'item-1',
                quantity: 5,
                quotationQuantity: 9,
                purchaseOrderItemId: 'po-line-2',
              },
              { itemId: 'item-1', quantity: 5, quotationQuantity: 7 },
            ],
          }),
        );

        const [writtenLines] = insertedInto(inventoryReceiptItems) as {
          quotationQuantity?: number;
        }[][];
        expect(writtenLines.map((line) => line.quotationQuantity)).toEqual([
          2,
          undefined,
          undefined,
        ]);
      });
    });

    describe('quantity against the purchase order line', () => {
      const orderedTen = () =>
        mockDb.query.purchaseOrderItems.findMany.mockResolvedValue([
          { id: purchaseOrderLineId, quantity: 10 },
        ]);
      const lineBody = (...quantities: number[]) =>
        purchaseBody({
          items: quantities.map((quantity) => ({
            itemId: 'item-1',
            quantity,
            purchaseOrderItemId: purchaseOrderLineId,
          })),
        });

      beforeEach(() => {
        queueSelects([{ id: supplierId }], [purchaseOrderLine()]);
        orderedTen();
      });

      it('counts only confirmed receipts and passes them the line ids', async () => {
        await create(lineBody(5));

        expect(receivedByLine).toHaveBeenCalledWith(mockDb, {
          purchaseOrderItemIds: [purchaseOrderLineId],
          statuses: [
            InventoryDocumentStatus.PENDING_IQC,
            InventoryDocumentStatus.IQC_COMPLETED,
            InventoryDocumentStatus.PENDING_RECEIPT,
            InventoryDocumentStatus.POSTED,
          ],
        });
      });

      it('allows receiving exactly the remaining quantity', async () => {
        receivedByLine.mockResolvedValue(new Map([[purchaseOrderLineId, 6]]));

        await create(lineBody(4));

        expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      });

      it('rejects receiving more than ordered minus received with 400 E154', async () => {
        receivedByLine.mockResolvedValue(new Map([[purchaseOrderLineId, 6]]));

        expect(await errorOf(create(lineBody(5)))).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E154,
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      });

      it('adds up two receipt lines on the same purchase order line', async () => {
        receivedByLine.mockResolvedValue(new Map([[purchaseOrderLineId, 5]]));

        expect(await errorOf(create(lineBody(3, 3)))).toMatchObject({
          errorCode: ErrorCode.E154,
        });
      });
    });

    describe('OTHER receipts', () => {
      const otherBody = (overrides: Record<string, unknown> = {}) =>
        purchaseBody({
          receiptType: InventoryReceiptType.OTHER,
          supplierId: undefined,
          reason: 'Kiểm kê thừa',
          ...overrides,
        });

      it.each([undefined, '', '   ', null])(
        'requires a reason (%j) with 400 E293',
        async (reason) => {
          expect(await errorOf(create(otherBody({ reason })))).toEqual({
            status: HttpStatus.BAD_REQUEST,
            errorCode: ErrorCode.E293,
          });
          expect(mockDb.transaction).not.toHaveBeenCalled();
        },
      );

      it.each([
        ['a supplier', { supplierId }],
        ['a partner', { partnerId: 'partner-id' }],
        ['a production job', { productionJobId: 'job-id' }],
      ])('forbids %s with 400 E294', async (_, overrides) => {
        expect(await errorOf(create(otherBody(overrides)))).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E294,
        });
      });

      it('forbids a purchase order line with 400 E294', async () => {
        queueSelects([purchaseOrderLine()]);

        expect(
          await errorOf(
            create(
              otherBody({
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
        ).toEqual({
          status: HttpStatus.BAD_REQUEST,
          errorCode: ErrorCode.E294,
        });
      });

      it('creates the receipt when it has a reason and no partner', async () => {
        await create(otherBody());

        expect(insertedInto(inventoryReceipts)).toEqual([
          expect.objectContaining({
            receiptType: InventoryReceiptType.OTHER,
            reason: 'Kiểm kê thừa',
          }),
        ]);
      });
    });

    describe('receipt date window', () => {
      // Hôm nay 30/11/2026 giờ VN, cho lùi 7 ngày: 23/11 đến 30/11.
      it.each(['2026-11-23', '2026-11-30'])(
        'accepts %s, the edge of the window',
        async (day) => {
          await create(
            purchaseBody({ receiptDate: new Date(`${day}T00:00:00Z`) }),
          );

          expect(mockDb.transaction).toHaveBeenCalledTimes(1);
        },
      );

      it.each(['2026-11-22', '2026-12-01'])(
        'rejects %s with 422 E335 and writes nothing',
        async (day) => {
          expect(
            await errorOf(
              create(
                purchaseBody({ receiptDate: new Date(`${day}T00:00:00Z`) }),
              ),
            ),
          ).toEqual({
            status: HttpStatus.UNPROCESSABLE_ENTITY,
            errorCode: ErrorCode.E335,
          });
          expect(mockDb.transaction).not.toHaveBeenCalled();
        },
      );

      it('counts today in Vietnam time, not UTC', async () => {
        // 18:00 UTC ngày 30/11 đã là 01:00 ngày 01/12 giờ VN.
        vi.setSystemTime(new Date('2026-11-30T18:00:00Z'));

        await create(
          purchaseBody({ receiptDate: new Date('2026-12-01T00:00:00Z') }),
        );

        expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      });
    });
  });
});
