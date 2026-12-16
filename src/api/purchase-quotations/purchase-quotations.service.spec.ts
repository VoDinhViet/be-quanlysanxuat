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
  PurchaseQuotationStatus,
  purchaseQuotationItemAllocations,
  purchaseQuotationItemSupplierFiles,
  purchaseQuotationItemSuppliers,
  purchaseQuotationItems,
  purchaseQuotations,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainable, chainableMock } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service.js';
import { PurchaseQuotationsService } from './purchase-quotations.service.js';

// `PurchaseOrdersService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../purchase-orders/purchase-orders.service.js', () => ({
  PurchaseOrdersService: class {},
}));
vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));

const quotationId = 'quotation-id';
const userId = 'user-id';

type SupplierQuote = {
  supplierId: string;
  unitPrice?: number;
  quotationUnit?: string;
  quotationQuantity?: number;
  leadTimeDays?: number;
  note?: string;
  fileIds?: string[];
};
type QuotationItemPayload = {
  itemId: string;
  allocations: {
    purchaseRequestItemId: string;
    quantity: number;
    quantityAdjustmentReason?: string;
  }[];
  suppliers: SupplierQuote[];
};

const supplierQuote = (
  supplierId: string,
  overrides: Partial<SupplierQuote> = {},
): SupplierQuote => ({ supplierId, unitPrice: 1000, ...overrides });

const quotationItem = (
  overrides: Partial<QuotationItemPayload> = {},
): QuotationItemPayload => ({
  itemId: 'item-a',
  allocations: [{ purchaseRequestItemId: 'request-item-1', quantity: 5 }],
  suppliers: [supplierQuote('supplier-1')],
  ...overrides,
});

describe('PurchaseQuotationsService create, update and delete', () => {
  let service: PurchaseQuotationsService;
  let filesService: { linkFiles: Mock };
  let insertedValues: Mock;
  let updatedValues: Mock;
  let tx: {
    select: Mock;
    insert: Mock;
    update: Mock;
    delete: Mock;
  };
  let mockDb: {
    select: Mock;
    selectDistinctOn: Mock;
    delete: Mock;
    transaction: Mock;
    query: { purchaseQuotations: { findFirst: Mock } };
  };
  let deleteWhere: Mock;
  const generateCode = vi.mocked(generateDocumentCode);

  const findFirstQuotation = () => mockDb.query.purchaseQuotations.findFirst;
  const foundQuotation = (status: PurchaseQuotationStatus) =>
    findFirstQuotation().mockResolvedValue({ id: quotationId, status });
  // Thứ tự `db.select` của `prepareQuotationItems`: đếm NCC trước, đọc dòng ĐXMH sau.
  const queueValidationSelects = (
    supplierCount: number,
    requestItems: { id: string; itemId: string; quantity: number }[] = [],
  ) => {
    mockDb.select
      .mockReturnValueOnce(chainable([{ total: supplierCount }]))
      .mockReturnValueOnce(chainable(requestItems));
  };
  const requestItem = (id: string, itemId = 'item-a') => ({
    id,
    itemId,
    quantity: 10,
  });
  const lockQuotation = (status: PurchaseQuotationStatus | undefined) =>
    tx.select.mockReturnValueOnce(chainable(status ? [{ status }] : []));
  const valuesInsertedInto = (table: unknown) => {
    const position = tx.insert.mock.calls.findIndex(
      (call: unknown[]) => call[0] === table,
    );
    return position < 0
      ? undefined
      : (insertedValues.mock.calls[position] as unknown[])[0];
  };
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
  const noTransaction = () => {
    expect(mockDb.transaction).not.toHaveBeenCalled();
    expect(filesService.linkFiles).not.toHaveBeenCalled();
  };

  beforeEach(async () => {
    insertedValues = chainableMock([{ id: quotationId }]);
    updatedValues = chainableMock(undefined);
    tx = {
      select: vi.fn(),
      insert: vi.fn(() => ({ values: insertedValues })),
      update: vi.fn(() => ({ set: updatedValues })),
      delete: vi.fn(() => ({ where: vi.fn() })),
    };
    deleteWhere = vi.fn();
    mockDb = {
      select: vi.fn(),
      selectDistinctOn: chainableMock([]),
      delete: vi.fn(() => ({ where: deleteWhere })),
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
      query: { purchaseQuotations: { findFirst: vi.fn() } },
    };
    filesService = { linkFiles: vi.fn() };
    generateCode.mockResolvedValue('RFQ-2026-00001');

    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseQuotationsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PurchaseOrdersService, useValue: {} },
        { provide: FilesService, useValue: filesService },
      ],
    }).compile();
    service = moduleRef.get(PurchaseQuotationsService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('getQuotation and getQuotationComparison', () => {
    it('answers 404 E117 when the quotation does not exist', async () => {
      findFirstQuotation().mockResolvedValue(undefined);

      expect(await errorOf(service.getQuotation(quotationId))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E117,
      });
      expect(
        await errorOf(service.getQuotationComparison(quotationId)),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E117 });
    });

    it('returns an empty comparison without reading allocations or last purchases', async () => {
      findFirstQuotation().mockResolvedValue({ id: quotationId, items: [] });

      expect(await service.getQuotationComparison(quotationId)).toEqual([]);
      expect(mockDb.select).not.toHaveBeenCalled();
      expect(mockDb.selectDistinctOn).not.toHaveBeenCalled();
    });
  });

  describe('getLastPurchases', () => {
    it('returns nothing and skips the supplier lookup when no item was ever bought', async () => {
      const lastPurchases = await service.getLastPurchases({
        itemIds: ['item-a'],
      });

      expect(lastPurchases).toEqual([]);
      expect(mockDb.select).not.toHaveBeenCalled();
    });
  });

  describe('createQuotation checks', () => {
    it.each([
      ['a quoted unit without a quantity', { quotationUnit: 'Thùng' }],
      ['a quoted quantity without a unit', { quotationQuantity: 3 }],
      [
        'a quoted quantity of 0',
        { quotationUnit: 'Thùng', quotationQuantity: 0 },
      ],
    ])(
      'rejects %s with 422 E314 before touching the database',
      async (_, quote) => {
        const payload = {
          items: [
            quotationItem({ suppliers: [supplierQuote('supplier-1', quote)] }),
          ],
        };

        expect(await errorOf(service.createQuotation(payload, userId))).toEqual(
          {
            status: HttpStatus.UNPROCESSABLE_ENTITY,
            errorCode: ErrorCode.E314,
          },
        );
        expect(mockDb.select).not.toHaveBeenCalled();
        noTransaction();
      },
    );

    it('accepts a unit and a positive quantity given together', async () => {
      queueValidationSelects(1, [requestItem('request-item-1')]);
      const payload = {
        items: [
          quotationItem({
            suppliers: [
              supplierQuote('supplier-1', {
                quotationUnit: 'Thùng',
                quotationQuantity: 2.5,
              }),
            ],
          }),
        ],
      };

      await service.createQuotation(payload, userId);

      expect(valuesInsertedInto(purchaseQuotationItemSuppliers)).toEqual([
        expect.objectContaining({
          quotationUnit: 'Thùng',
          quotationQuantity: 2.5,
        }),
      ]);
    });

    it('answers 404 E019 when a supplier is missing or deleted, counting each supplier once', async () => {
      queueValidationSelects(1);
      const payload = {
        items: [
          quotationItem({
            suppliers: [supplierQuote('supplier-1'), supplierQuote('ghost')],
          }),
          quotationItem({
            itemId: 'item-b',
            suppliers: [supplierQuote('supplier-1')],
          }),
        ],
      };

      expect(await errorOf(service.createQuotation(payload, userId))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E019,
      });
      noTransaction();
    });

    it('answers 409 E129 when one supplier quotes the same item twice with different terms', async () => {
      const payload = {
        items: [
          quotationItem({ suppliers: [supplierQuote('supplier-1')] }),
          quotationItem({
            allocations: [
              { purchaseRequestItemId: 'request-item-2', quantity: 3 },
            ],
            suppliers: [supplierQuote('supplier-1', { unitPrice: 2000 })],
          }),
        ],
      };

      expect(await errorOf(service.createQuotation(payload, userId))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E129,
      });
      expect(mockDb.select).not.toHaveBeenCalled();
      noTransaction();
    });

    it('merges two lines of the same item into one row with both allocations and one supplier', async () => {
      queueValidationSelects(1, [
        requestItem('request-item-1'),
        requestItem('request-item-2'),
      ]);
      const payload = {
        items: [
          quotationItem(),
          quotationItem({
            allocations: [
              { purchaseRequestItemId: 'request-item-2', quantity: 3 },
            ],
          }),
        ],
      };

      await service.createQuotation(payload, userId);

      expect(valuesInsertedInto(purchaseQuotationItems)).toHaveLength(1);
      expect(valuesInsertedInto(purchaseQuotationItemAllocations)).toEqual([
        expect.objectContaining({
          purchaseRequestItemId: 'request-item-1',
          quantity: 5,
        }),
        expect.objectContaining({
          purchaseRequestItemId: 'request-item-2',
          quantity: 3,
        }),
      ]);
      expect(valuesInsertedInto(purchaseQuotationItemSuppliers)).toHaveLength(
        1,
      );
    });

    it('answers 400 E150 when an item has no allocation', async () => {
      queueValidationSelects(1);
      const payload = { items: [quotationItem({ allocations: [] })] };

      expect(await errorOf(service.createQuotation(payload, userId))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E150,
      });
      noTransaction();
    });

    it('answers 409 E128 when a request line is allocated twice, even under two items', async () => {
      queueValidationSelects(1);
      const payload = {
        items: [
          quotationItem(),
          quotationItem({
            itemId: 'item-b',
            allocations: [
              { purchaseRequestItemId: 'request-item-1', quantity: 1 },
            ],
          }),
        ],
      };

      expect(await errorOf(service.createQuotation(payload, userId))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E128,
      });
      noTransaction();
    });

    it('answers 409 E125 when a request line is not on an approved request or was cancelled', async () => {
      queueValidationSelects(1, []);
      const payload = { items: [quotationItem()] };

      expect(await errorOf(service.createQuotation(payload, userId))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E125,
      });
      noTransaction();
    });

    it('answers 409 E149 when the request line belongs to another item', async () => {
      queueValidationSelects(1, [requestItem('request-item-1', 'item-other')]);
      const payload = { items: [quotationItem()] };

      expect(await errorOf(service.createQuotation(payload, userId))).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E149,
      });
      noTransaction();
    });

    it('answers 400 E265 when an allocated quantity is not positive', async () => {
      queueValidationSelects(1, [requestItem('request-item-1')]);
      const payload = {
        items: [
          quotationItem({
            allocations: [
              { purchaseRequestItemId: 'request-item-1', quantity: 0 },
            ],
          }),
        ],
      };

      expect(await errorOf(service.createQuotation(payload, userId))).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E265,
      });
      noTransaction();
    });

    it('lets an allocation exceed the quantity of the request line', async () => {
      queueValidationSelects(1, [requestItem('request-item-1')]);
      const payload = {
        items: [
          quotationItem({
            allocations: [
              { purchaseRequestItemId: 'request-item-1', quantity: 999 },
            ],
          }),
        ],
      };

      await service.createQuotation(payload, userId);

      expect(valuesInsertedInto(purchaseQuotationItemAllocations)).toEqual([
        expect.objectContaining({ quantity: 999 }),
      ]);
    });
  });

  describe('createQuotation writes', () => {
    it('writes the header with a generated code and the creator, then the lines', async () => {
      queueValidationSelects(2, [requestItem('request-item-1')]);
      const payload = {
        note: 'Hỏi giá tháng 12',
        items: [
          quotationItem({
            suppliers: [
              supplierQuote('supplier-1', { leadTimeDays: 7 }),
              supplierQuote('supplier-2', { unitPrice: 900 }),
            ],
          }),
        ],
      };

      await service.createQuotation(payload, userId);

      expect(generateCode).toHaveBeenCalledWith(
        tx,
        DocumentType.PURCHASE_QUOTATION,
      );
      expect(valuesInsertedInto(purchaseQuotations)).toEqual({
        note: 'Hỏi giá tháng 12',
        exchangeRate: null,
        code: 'RFQ-2026-00001',
        createdBy: userId,
      });
      const [insertedItem] = valuesInsertedInto(purchaseQuotationItems) as {
        id: string;
        quotationId: string;
        itemId: string;
      }[];
      expect(insertedItem).toMatchObject({
        quotationId,
        itemId: 'item-a',
      });
      expect(valuesInsertedInto(purchaseQuotationItemAllocations)).toEqual([
        {
          purchaseRequestItemId: 'request-item-1',
          quantity: 5,
          quotationItemId: insertedItem.id,
        },
      ]);
      expect(valuesInsertedInto(purchaseQuotationItemSuppliers)).toEqual([
        expect.objectContaining({
          supplierId: 'supplier-1',
          leadTimeDays: 7,
          quotationItemId: insertedItem.id,
        }),
        expect.objectContaining({
          supplierId: 'supplier-2',
          unitPrice: 900,
          quotationItemId: insertedItem.id,
        }),
      ]);
      expect(valuesInsertedInto(purchaseQuotationItemSupplierFiles)).toBe(
        undefined,
      );
    });

    it('links the evidence files before the transaction and stores them per supplier row', async () => {
      queueValidationSelects(2, [requestItem('request-item-1')]);
      const payload = {
        items: [
          quotationItem({
            suppliers: [
              supplierQuote('supplier-1', { fileIds: ['file-1', 'file-2'] }),
              supplierQuote('supplier-2'),
            ],
          }),
        ],
      };

      await service.createQuotation(payload, userId);

      expect(filesService.linkFiles).toHaveBeenCalledWith(['file-1', 'file-2']);
      expect(filesService.linkFiles.mock.invocationCallOrder[0]).toBeLessThan(
        mockDb.transaction.mock.invocationCallOrder[0],
      );
      const insertedSuppliers = valuesInsertedInto(
        purchaseQuotationItemSuppliers,
      ) as { id: string; supplierId: string }[];
      const firstSupplierRow = insertedSuppliers.find(
        (insertedSupplier) => insertedSupplier.supplierId === 'supplier-1',
      );
      expect(valuesInsertedInto(purchaseQuotationItemSupplierFiles)).toEqual([
        { quotationItemSupplierId: firstSupplierRow!.id, fileId: 'file-1' },
        { quotationItemSupplierId: firstSupplierRow!.id, fileId: 'file-2' },
      ]);
    });

    it('does not link any file when no supplier carries one', async () => {
      queueValidationSelects(1, [requestItem('request-item-1')]);

      await service.createQuotation({ items: [quotationItem()] }, userId);

      expect(filesService.linkFiles).not.toHaveBeenCalled();
    });

    it('writes only the header when the payload has no item', async () => {
      queueValidationSelects(0);

      await service.createQuotation({ items: [] }, userId);

      expect(valuesInsertedInto(purchaseQuotations)).toBeDefined();
      expect(valuesInsertedInto(purchaseQuotationItems)).toBeUndefined();
      expect(valuesInsertedInto(purchaseQuotationItemAllocations)).toBe(
        undefined,
      );
    });
  });

  describe('updateQuotation', () => {
    const payload = { note: 'Sửa', items: [quotationItem()] };

    it('answers 404 E117 when the quotation does not exist', async () => {
      findFirstQuotation().mockResolvedValue(undefined);

      expect(
        await errorOf(service.updateQuotation(quotationId, payload)),
      ).toEqual({ status: HttpStatus.NOT_FOUND, errorCode: ErrorCode.E117 });
      noTransaction();
    });

    it.each([
      PurchaseQuotationStatus.PENDING_APPROVAL,
      PurchaseQuotationStatus.APPROVED,
      PurchaseQuotationStatus.CANCELLED,
    ])(
      'answers 409 E118 for a %s quotation before validating the payload',
      async (status) => {
        foundQuotation(status);

        expect(
          await errorOf(service.updateQuotation(quotationId, payload)),
        ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E118 });
        expect(mockDb.select).not.toHaveBeenCalled();
        noTransaction();
      },
    );

    it('validates the payload like create, before opening the transaction', async () => {
      foundQuotation(PurchaseQuotationStatus.DRAFT);
      queueValidationSelects(1, []);

      expect(
        await errorOf(service.updateQuotation(quotationId, payload)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E125 });
      noTransaction();
    });

    it('answers 409 E118 without writing when the locked row is no longer editable', async () => {
      foundQuotation(PurchaseQuotationStatus.DRAFT);
      queueValidationSelects(1, [requestItem('request-item-1')]);
      lockQuotation(PurchaseQuotationStatus.PENDING_APPROVAL);

      expect(
        await errorOf(service.updateQuotation(quotationId, payload)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E118 });
      expect(tx.delete).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('answers 409 E118 when the locked row vanished', async () => {
      foundQuotation(PurchaseQuotationStatus.DRAFT);
      queueValidationSelects(1, [requestItem('request-item-1')]);
      lockQuotation(undefined);

      expect(
        await errorOf(service.updateQuotation(quotationId, payload)),
      ).toEqual({ status: HttpStatus.CONFLICT, errorCode: ErrorCode.E118 });
      expect(tx.delete).not.toHaveBeenCalled();
    });

    it('replaces all lines and updates the note of a DRAFT without changing its status', async () => {
      foundQuotation(PurchaseQuotationStatus.DRAFT);
      queueValidationSelects(1, [requestItem('request-item-1')]);
      lockQuotation(PurchaseQuotationStatus.DRAFT);

      await service.updateQuotation(quotationId, payload);

      expect(tx.delete).toHaveBeenCalledWith(purchaseQuotationItems);
      expect(valuesInsertedInto(purchaseQuotationItems)).toEqual([
        expect.objectContaining({ quotationId, itemId: 'item-a' }),
      ]);
      expect(valuesSetOn(purchaseQuotations)).toEqual([
        { note: 'Sửa', exchangeRate: null },
      ]);
    });

    it('writes only the exchange rate on the header when only the lines are sent', async () => {
      foundQuotation(PurchaseQuotationStatus.DRAFT);
      queueValidationSelects(1, [requestItem('request-item-1')]);
      lockQuotation(PurchaseQuotationStatus.DRAFT);

      await service.updateQuotation(quotationId, { items: [quotationItem()] });

      expect(tx.delete).toHaveBeenCalledWith(purchaseQuotationItems);
      expect(valuesSetOn(purchaseQuotations)).toEqual([{ exchangeRate: null }]);
    });

    it('sends a REJECTED quotation back to DRAFT after the edit', async () => {
      foundQuotation(PurchaseQuotationStatus.REJECTED);
      queueValidationSelects(1, [requestItem('request-item-1')]);
      lockQuotation(PurchaseQuotationStatus.REJECTED);

      await service.updateQuotation(quotationId, payload);

      expect(valuesSetOn(purchaseQuotations)).toEqual([
        { note: 'Sửa', exchangeRate: null },
        { status: PurchaseQuotationStatus.DRAFT },
      ]);
    });
  });

  describe('deleteQuotation', () => {
    it('answers 404 E117 when the quotation does not exist', async () => {
      findFirstQuotation().mockResolvedValue(undefined);

      expect(await errorOf(service.deleteQuotation(quotationId))).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E117,
      });
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it.each([
      PurchaseQuotationStatus.PENDING_APPROVAL,
      PurchaseQuotationStatus.APPROVED,
      PurchaseQuotationStatus.REJECTED,
      PurchaseQuotationStatus.CANCELLED,
    ])(
      'answers 409 E118 for a %s quotation and deletes nothing',
      async (status) => {
        foundQuotation(status);

        expect(await errorOf(service.deleteQuotation(quotationId))).toEqual({
          status: HttpStatus.CONFLICT,
          errorCode: ErrorCode.E118,
        });
        expect(mockDb.delete).not.toHaveBeenCalled();
      },
    );

    it('deletes a DRAFT quotation', async () => {
      foundQuotation(PurchaseQuotationStatus.DRAFT);

      await service.deleteQuotation(quotationId);

      expect(mockDb.delete).toHaveBeenCalledWith(purchaseQuotations);
      expect(deleteWhere).toHaveBeenCalledTimes(1);
    });
  });
});
