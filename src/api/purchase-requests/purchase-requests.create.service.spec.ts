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
  ItemType,
  PurchaseRequestStatus,
  purchaseRequestItems,
  purchaseRequests,
} from '../../database/schemas/index.js';
import { AppException } from '../../exceptions/app.exception.js';
import { chainableMock } from '../../test-utils/chainable-mock.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { PurchaseRequestsService } from './purchase-requests.service.js';

// `PdfRendererService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class {},
}));
vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));

const userId = 'user-id';
const departmentId = 'department-id';
const purchaseRequestId = 'purchase-request-id';
const steelId = 'item-steel';
const boltId = 'item-bolt';

const newRequest = (overrides: Record<string, unknown> = {}) => ({
  neededDate: new Date('2026-12-20T00:00:00Z'),
  departmentId,
  note: 'Bổ sung vật tư bảo trì',
  items: [
    { itemId: steelId, quantity: 10, note: 'Thép tấm' },
    { itemId: boltId, quantity: 200 },
  ],
  ...overrides,
});

describe('PurchaseRequestsService creating', () => {
  let service: PurchaseRequestsService;
  let insertedValues: Mock;
  let updatedValues: Mock;
  let tx: {
    insert: Mock;
    update: Mock;
    query: {
      purchaseRequests: { findFirst: Mock };
      purchaseRequestItems: { findMany: Mock };
    };
  };
  let mockDb: {
    transaction: Mock;
    query: {
      departments: { findFirst: Mock };
      items: { findMany: Mock };
    };
  };
  const generateCode = vi.mocked(generateDocumentCode);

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
  const foundItems = (...types: ItemType[]) =>
    mockDb.query.items.findMany.mockResolvedValue(
      types.map((type, index) => ({ id: [steelId, boltId][index], type })),
    );

  beforeEach(async () => {
    insertedValues = chainableMock([{ id: purchaseRequestId }]);
    updatedValues = chainableMock(undefined);
    tx = {
      insert: vi.fn(() => ({ values: insertedValues })),
      update: vi.fn(() => ({ set: updatedValues })),
      query: {
        purchaseRequests: { findFirst: vi.fn() },
        purchaseRequestItems: { findMany: vi.fn() },
      },
    };
    mockDb = {
      transaction: vi.fn((callback: (transaction: unknown) => unknown) =>
        callback(tx),
      ),
      query: {
        departments: { findFirst: vi.fn().mockResolvedValue({ id: 'd' }) },
        items: { findMany: vi.fn() },
      },
    };
    generateCode.mockResolvedValue('PR-00001');
    foundItems(ItemType.SUPPLY, ItemType.SUPPLY);

    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseRequestsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PdfRendererService, useValue: { render: vi.fn() } },
      ],
    }).compile();
    service = moduleRef.get(PurchaseRequestsService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('createPurchaseRequest', () => {
    it('writes the header with a generated code and the caller as creator, then the lines', async () => {
      await service.createPurchaseRequest(newRequest(), userId);

      expect(generateCode).toHaveBeenCalledWith(
        tx,
        DocumentType.PURCHASE_REQUEST,
      );
      expect(valuesOfInsert(purchaseRequests)).toEqual({
        neededDate: new Date('2026-12-20T00:00:00Z'),
        departmentId,
        note: 'Bổ sung vật tư bảo trì',
        code: 'PR-00001',
        createdBy: userId,
      });
      expect(valuesOfInsert(purchaseRequestItems)).toEqual([
        {
          itemId: steelId,
          quantity: 10,
          note: 'Thép tấm',
          purchaseRequestId,
        },
        { itemId: boltId, quantity: 200, purchaseRequestId },
      ]);
    });

    it('leaves the status and the production links to the column defaults', async () => {
      await service.createPurchaseRequest(newRequest(), userId);

      const header = valuesOfInsert(purchaseRequests) as Record<
        string,
        unknown
      >;
      expect(header).not.toHaveProperty('status');
      expect(header).not.toHaveProperty('productionOrderId');
      expect(header).not.toHaveProperty('productionJobId');
    });

    it('rejects an unknown department with 404 E014 and writes nothing', async () => {
      mockDb.query.departments.findFirst.mockResolvedValue(undefined);

      const error = await errorOf(
        service.createPurchaseRequest(newRequest(), userId),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E014,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects an empty line list with 400 E146 without querying the items', async () => {
      const error = await errorOf(
        service.createPurchaseRequest(newRequest({ items: [] }), userId),
      );

      expect(error).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E146,
      });
      expect(mockDb.query.items.findMany).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects the same item twice in one payload with 409 E147', async () => {
      const error = await errorOf(
        service.createPurchaseRequest(
          newRequest({
            items: [
              { itemId: steelId, quantity: 1 },
              { itemId: steelId, quantity: 2 },
            ],
          }),
          userId,
        ),
      );

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E147,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects an unknown or deleted item with 404 E007', async () => {
      foundItems(ItemType.SUPPLY);

      const error = await errorOf(
        service.createPurchaseRequest(newRequest(), userId),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E007,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a finished good line with 400 E148', async () => {
      foundItems(ItemType.SUPPLY, ItemType.FG);

      const error = await errorOf(
        service.createPurchaseRequest(newRequest(), userId),
      );

      expect(error).toEqual({
        status: HttpStatus.BAD_REQUEST,
        errorCode: ErrorCode.E148,
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
      expect(generateCode).not.toHaveBeenCalled();
    });
  });

  describe('createPurchaseRequestItems', () => {
    const payload = { items: [{ itemId: boltId, quantity: 5 }] };
    const requestInStatus = (status: PurchaseRequestStatus) =>
      tx.query.purchaseRequests.findFirst.mockResolvedValue({
        id: purchaseRequestId,
        status,
      });

    beforeEach(() => {
      foundItems(ItemType.SUPPLY);
      tx.query.purchaseRequestItems.findMany.mockResolvedValue([]);
    });

    it('appends the lines to a draft without touching its status', async () => {
      requestInStatus(PurchaseRequestStatus.DRAFT);

      await service.createPurchaseRequestItems(purchaseRequestId, payload);

      expect(valuesOfInsert(purchaseRequestItems)).toEqual([
        { itemId: boltId, quantity: 5, purchaseRequestId },
      ]);
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('moves a rejected request back to draft before appending', async () => {
      requestInStatus(PurchaseRequestStatus.REJECTED);

      await service.createPurchaseRequestItems(purchaseRequestId, payload);

      expect(tx.update).toHaveBeenCalledWith(purchaseRequests);
      expect(updatedValues).toHaveBeenCalledWith({
        status: PurchaseRequestStatus.DRAFT,
      });
      expect(tx.insert).toHaveBeenCalledWith(purchaseRequestItems);
    });

    it.each([
      PurchaseRequestStatus.PENDING_APPROVAL,
      PurchaseRequestStatus.APPROVED,
    ])('rejects a %s request with 409 E114', async (status) => {
      requestInStatus(status);

      const error = await errorOf(
        service.createPurchaseRequestItems(purchaseRequestId, payload),
      );

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E114,
      });
      expect(tx.insert).not.toHaveBeenCalled();
      expect(tx.update).not.toHaveBeenCalled();
    });

    it('rejects an unknown request with 404 E112', async () => {
      tx.query.purchaseRequests.findFirst.mockResolvedValue(undefined);

      const error = await errorOf(
        service.createPurchaseRequestItems(purchaseRequestId, payload),
      );

      expect(error).toEqual({
        status: HttpStatus.NOT_FOUND,
        errorCode: ErrorCode.E112,
      });
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('rejects an item already on the request with 409 E287 and inserts nothing', async () => {
      requestInStatus(PurchaseRequestStatus.DRAFT);
      tx.query.purchaseRequestItems.findMany.mockResolvedValue([
        { itemId: boltId },
      ]);

      const error = await errorOf(
        service.createPurchaseRequestItems(purchaseRequestId, payload),
      );

      expect(error).toEqual({
        status: HttpStatus.CONFLICT,
        errorCode: ErrorCode.E287,
      });
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('validates the payload before opening the transaction', async () => {
      foundItems(ItemType.FG);

      const fgError = await errorOf(
        service.createPurchaseRequestItems(purchaseRequestId, payload),
      );
      const emptyError = await errorOf(
        service.createPurchaseRequestItems(purchaseRequestId, { items: [] }),
      );
      const duplicateError = await errorOf(
        service.createPurchaseRequestItems(purchaseRequestId, {
          items: [
            { itemId: boltId, quantity: 1 },
            { itemId: boltId, quantity: 2 },
          ],
        }),
      );

      expect(fgError.errorCode).toBe(ErrorCode.E148);
      expect(emptyError.errorCode).toBe(ErrorCode.E146);
      expect(duplicateError.errorCode).toBe(ErrorCode.E147);
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });
  });
});
