import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { DocumentType } from '../../common/utils/document-sequence';
import { ErrorCode } from '../../constants/error-code.constant';
import { DRIZZLE } from '../../database/database.module';
import {
  InventoryDocumentStatus,
  inventoryIssues,
  outboundOrderItems,
  outboundOrders,
  OutboundOrderStatus,
} from '../../database/schemas';
import { AppException } from '../../exceptions/app.exception';
import { chainable, chainableMock } from '../../test-utils/chainable-mock';
import { getInventoryBalancesForUpdate } from '../inventory/item-stock.query';
import { OutboundOrdersService } from './outbound-orders.service';
import { getOutboundHeldQuantities } from './outbound-orders.query';
import { generateDocumentCode } from '../../common/utils/document-sequence';

jest.mock('../../common/utils/document-sequence', () => ({
  ...jest.requireActual<object>('../../common/utils/document-sequence'),
  generateDocumentCode: jest.fn(),
}));
jest.mock('../inventory/item-stock.query', () => ({
  ...jest.requireActual<object>('../inventory/item-stock.query'),
  getInventoryBalancesForUpdate: jest.fn(),
}));
jest.mock('./outbound-orders.query', () => ({
  ...jest.requireActual<object>('./outbound-orders.query'),
  getOutboundHeldQuantities: jest.fn(),
}));

jest.mock('../orders/orders.query', () => ({
  ...jest.requireActual<object>('../orders/orders.query'),
  issuedQuantityByOrderItemIdSubquery: jest.fn(() => ({})),
}));

const outboundOrderId = 'outbound-order-id';
const customerId = 'customer-id';
const itemId = 'item-id';
const lineOf = (quantity: number, overrides: Record<string, unknown> = {}) => ({
  orderItemId: 'order-item-id',
  itemId,
  quantity,
  ...overrides,
});

describe('OutboundOrdersService', () => {
  let service: OutboundOrdersService;
  let insertedValues: jest.Mock;
  let updatedValues: jest.Mock;
  let tx: {
    select: jest.Mock;
    insert: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
    query: { orderItems: { findMany: jest.Mock } };
  };
  let mockDb: {
    query: {
      outboundOrders: { findFirst: jest.Mock };
      customers: { findFirst: jest.Mock };
    };
    select: jest.Mock;
    delete: jest.Mock;
    transaction: jest.Mock;
  };
  const generateCode = jest.mocked(generateDocumentCode);
  const lockBalances = jest.mocked(getInventoryBalancesForUpdate);
  const heldByOthers = jest.mocked(getOutboundHeldQuantities);

  // `tx.select` lần lượt trả: dòng DO bị khoá (nếu có), rồi các dòng của `ensureOutboundLinesIssuable`.
  let queuedSelects: unknown[];
  const queueSelects = (...selectResults: unknown[]) => {
    queuedSelects.push(...selectResults);
  };
  const lockedOutboundOrder = (
    status: OutboundOrderStatus,
    fulfillmentDate = new Date('2099-12-10'),
  ) => [{ id: outboundOrderId, status, fulfillmentDate, customerId }];
  const setStock = (onHand: number, heldByOtherOrders = 0) => {
    lockBalances.mockResolvedValue([{ itemId, quantity: onHand }]);
    heldByOthers.mockResolvedValue(new Map([[itemId, heldByOtherOrders]]));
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

  beforeEach(async () => {
    insertedValues = chainableMock([{ id: outboundOrderId }]);
    updatedValues = chainableMock(undefined);
    tx = {
      select: jest.fn(),
      insert: jest.fn(() => ({ values: insertedValues })),
      update: jest.fn(() => ({ set: updatedValues })),
      delete: chainableMock(undefined),
      query: {
        orderItems: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'order-item-id', itemId, order: { customerId } },
            { id: 'other-order-item-id', itemId, order: { customerId } },
          ]),
        },
      },
    };
    mockDb = {
      query: {
        outboundOrders: { findFirst: jest.fn() },
        customers: { findFirst: jest.fn() },
      },
      select: jest.fn(),
      delete: chainableMock(undefined),
      transaction: jest.fn((callback: (transaction: unknown) => unknown) =>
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
    generateCode.mockResolvedValue('DO-261202-001');
    setStock(100);

    const moduleRef = await Test.createTestingModule({
      providers: [
        OutboundOrdersService,
        { provide: DRIZZLE, useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(OutboundOrdersService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  describe('createOutboundOrder', () => {
    const reqDto = {
      customerId,
      fulfillmentDate: new Date('2099-12-10'),
      fulfillmentType: 'STANDARD',
      note: 'Giao sớm',
      items: [lineOf(3), lineOf(2, { note: 'Dòng hai' })],
    } as never;

    beforeEach(() => {
      mockDb.query.customers.findFirst.mockResolvedValue({ id: customerId });
      queueSelects([
        { itemId, quantity: 3 },
        { itemId, quantity: 2 },
      ]);
    });

    it('rejects an unknown customer with 404 E009 before opening a transaction', async () => {
      mockDb.query.customers.findFirst.mockResolvedValue(undefined);

      const error = await errorOf(
        service.createOutboundOrder(reqDto, 'user-1'),
      );

      expect(error.status).toBe(HttpStatus.NOT_FOUND);
      expect(error.errorCode).toBe(ErrorCode.E009);
      expect(mockDb.transaction).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('rejects a fulfillment date in the past with 422 E338 before opening a transaction', async () => {
      const error = await errorOf(
        service.createOutboundOrder(
          {
            customerId,
            fulfillmentDate: new Date('2020-01-01'),
            items: [],
          } as never,
          'user-1',
        ),
      );

      expect(error.status).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
      expect(error.errorCode).toBe(ErrorCode.E338);
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('numbers the document by the Vietnam day it is created, not the fulfillment date', async () => {
      // 20:00 UTC ngày 01/12 đã là 03:00 ngày 02/12 ở Việt Nam.
      jest.useFakeTimers({
        now: new Date('2026-12-01T20:00:00Z'),
        doNotFake: [
          'nextTick',
          'setImmediate',
          'clearImmediate',
          'setTimeout',
          'clearTimeout',
          'setInterval',
          'clearInterval',
          'queueMicrotask',
          'hrtime',
          'performance',
        ],
      });

      await service.createOutboundOrder(reqDto, 'user-1');

      expect(generateCode).toHaveBeenCalledWith(
        tx,
        DocumentType.OUTBOUND_ORDER,
        261202,
      );
    });

    it('inserts the header as the creator with the generated code and no lines in it', async () => {
      await service.createOutboundOrder(reqDto, 'user-1');

      expect(valuesOfInsert(outboundOrders)).toEqual({
        customerId,
        fulfillmentDate: new Date('2099-12-10'),
        fulfillmentType: 'STANDARD',
        note: 'Giao sớm',
        code: 'DO-261202-001',
        createdBy: 'user-1',
      });
    });

    it('inserts the lines under the new document in input order', async () => {
      await service.createOutboundOrder(reqDto, 'user-1');

      expect(valuesOfInsert(outboundOrderItems)).toEqual([
        { ...lineOf(3), outboundOrderId, sortOrder: 0 },
        { ...lineOf(2, { note: 'Dòng hai' }), outboundOrderId, sortOrder: 1 },
      ]);
    });

    it('checks the quantity only after the lines are written', async () => {
      await service.createOutboundOrder(reqDto, 'user-1');

      const lastInsertOrder = Math.max(...tx.insert.mock.invocationCallOrder);
      expect(lockBalances.mock.invocationCallOrder[0]).toBeGreaterThan(
        lastInsertOrder,
      );
      expect(lockBalances).toHaveBeenCalledWith(tx, [itemId]);
    });

    it('leaves the new document out of the quantity it competes with', async () => {
      await service.createOutboundOrder(reqDto, 'user-1');

      expect(heldByOthers).toHaveBeenCalledWith(tx, {
        itemIds: [itemId],
        excludeOutboundOrderId: outboundOrderId,
      });
    });

    it('rejects with 409 E194 when the lines of one item together exceed the stock', async () => {
      setStock(4);

      const error = await errorOf(
        service.createOutboundOrder(reqDto, 'user-1'),
      );

      expect(error.status).toBe(HttpStatus.CONFLICT);
      expect(error.errorCode).toBe(ErrorCode.E194);
    });

    it('accepts a total equal to the stock', async () => {
      setStock(5);

      await expect(
        service.createOutboundOrder(reqDto, 'user-1'),
      ).resolves.toBeUndefined();
    });

    it('subtracts what other documents hold from the stock', async () => {
      setStock(10, 6);

      const error = await errorOf(
        service.createOutboundOrder(reqDto, 'user-1'),
      );

      expect(error.errorCode).toBe(ErrorCode.E194);
    });

    it('accepts a total equal to the stock minus what others hold', async () => {
      setStock(10, 5);

      await expect(
        service.createOutboundOrder(reqDto, 'user-1'),
      ).resolves.toBeUndefined();
    });

    it('treats an item with no balance row as having no stock', async () => {
      lockBalances.mockResolvedValue([]);
      heldByOthers.mockResolvedValue(new Map());

      const error = await errorOf(
        service.createOutboundOrder(reqDto, 'user-1'),
      );

      expect(error.errorCode).toBe(ErrorCode.E194);
    });

    it('checks every item, so one short item fails the whole document', async () => {
      queuedSelects = [];
      queueSelects([
        { itemId, quantity: 1 },
        { itemId: 'other-item-id', quantity: 5 },
      ]);
      lockBalances.mockResolvedValue([
        { itemId, quantity: 10 },
        { itemId: 'other-item-id', quantity: 4 },
      ]);
      heldByOthers.mockResolvedValue(new Map());

      const error = await errorOf(
        service.createOutboundOrder(reqDto, 'user-1'),
      );

      expect(error.errorCode).toBe(ErrorCode.E194);
      expect(lockBalances).toHaveBeenCalledWith(tx, [itemId, 'other-item-id']);
    });
  });

  describe('updateOutboundOrder', () => {
    const reqDto = {
      note: 'Sửa ghi chú',
      fulfillmentType: 'PICKUP',
      items: [lineOf(4), lineOf(1)],
    } as never;

    it('rejects a changed fulfillment date in the past with 422 E338 and writes nothing', async () => {
      queueSelects(lockedOutboundOrder(OutboundOrderStatus.DRAFT));

      const error = await errorOf(
        service.updateOutboundOrder(outboundOrderId, {
          fulfillmentDate: new Date('2020-01-01'),
          items: [lineOf(4)],
        }),
      );

      expect(error.status).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
      expect(error.errorCode).toBe(ErrorCode.E338);
      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('accepts the stored past fulfillment date resent unchanged by the edit form', async () => {
      const pastDate = new Date('2020-01-01');
      queueSelects(lockedOutboundOrder(OutboundOrderStatus.DRAFT, pastDate), [
        { itemId, quantity: 4 },
      ]);
      setStock(100);

      await service.updateOutboundOrder(outboundOrderId, {
        fulfillmentDate: pastDate,
        items: [lineOf(4)],
      });

      expect(tx.update).toHaveBeenCalled();
    });

    it('rejects an unknown document with 404 E195 and writes nothing', async () => {
      queueSelects([]);

      const error = await errorOf(
        service.updateOutboundOrder(outboundOrderId, reqDto),
      );

      expect(error.status).toBe(HttpStatus.NOT_FOUND);
      expect(error.errorCode).toBe(ErrorCode.E195);
      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.delete).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it.each([
      OutboundOrderStatus.PENDING_APPROVAL,
      OutboundOrderStatus.PENDING_DELIVERY,
      OutboundOrderStatus.REJECTED,
      OutboundOrderStatus.DELIVERED,
      OutboundOrderStatus.CANCELLED,
    ])(
      'rejects a %s document with 409 E259 and writes nothing',
      async (status) => {
        queueSelects(lockedOutboundOrder(status));

        const error = await errorOf(
          service.updateOutboundOrder(outboundOrderId, reqDto),
        );

        expect(error.status).toBe(HttpStatus.CONFLICT);
        expect(error.errorCode).toBe(ErrorCode.E259);
        expect(tx.update).not.toHaveBeenCalled();
        expect(tx.delete).not.toHaveBeenCalled();
        expect(tx.insert).not.toHaveBeenCalled();
        expect(lockBalances).not.toHaveBeenCalled();
      },
    );

    it('updates the header without the lines, then replaces every line', async () => {
      queueSelects(lockedOutboundOrder(OutboundOrderStatus.DRAFT), [
        { itemId, quantity: 4 },
        { itemId, quantity: 1 },
      ]);

      await service.updateOutboundOrder(outboundOrderId, reqDto);

      expect(tx.update).toHaveBeenCalledWith(outboundOrders);
      expect((updatedValues.mock.calls[0] as unknown[])[0]).toEqual({
        note: 'Sửa ghi chú',
        fulfillmentType: 'PICKUP',
      });
      expect(tx.delete).toHaveBeenCalledWith(outboundOrderItems);
      expect(valuesOfInsert(outboundOrderItems)).toEqual([
        { ...lineOf(4), outboundOrderId, sortOrder: 0 },
        { ...lineOf(1), outboundOrderId, sortOrder: 1 },
      ]);
    });

    it('replaces the lines without touching the header when the body only has items', async () => {
      queueSelects(lockedOutboundOrder(OutboundOrderStatus.DRAFT), [
        { itemId, quantity: 4 },
      ]);

      await service.updateOutboundOrder(outboundOrderId, {
        items: [lineOf(4)],
      });

      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.delete).toHaveBeenCalledWith(outboundOrderItems);
      expect(valuesOfInsert(outboundOrderItems)).toEqual([
        { ...lineOf(4), outboundOrderId, sortOrder: 0 },
      ]);
    });

    it('deletes the old lines before inserting the new ones and checks the stock last', async () => {
      queueSelects(lockedOutboundOrder(OutboundOrderStatus.DRAFT), [
        { itemId, quantity: 5 },
      ]);

      await service.updateOutboundOrder(outboundOrderId, reqDto);

      const [deleteOrder] = tx.delete.mock.invocationCallOrder;
      const [insertOrder] = tx.insert.mock.invocationCallOrder;
      const [lockOrder] = lockBalances.mock.invocationCallOrder;
      expect(deleteOrder).toBeLessThan(insertOrder);
      expect(insertOrder).toBeLessThan(lockOrder);
    });

    it('rejects with 409 E194 when the new lines exceed what the others leave', async () => {
      queueSelects(lockedOutboundOrder(OutboundOrderStatus.DRAFT), [
        { itemId, quantity: 5 },
      ]);
      setStock(10, 6);

      const error = await errorOf(
        service.updateOutboundOrder(outboundOrderId, reqDto),
      );

      expect(error.errorCode).toBe(ErrorCode.E194);
      expect(heldByOthers).toHaveBeenCalledWith(tx, {
        itemIds: [itemId],
        excludeOutboundOrderId: outboundOrderId,
      });
    });
  });

  describe('deleteOutboundOrder', () => {
    it('rejects an unknown document with 404 E195', async () => {
      mockDb.query.outboundOrders.findFirst.mockResolvedValue(undefined);

      const error = await errorOf(service.deleteOutboundOrder(outboundOrderId));

      expect(error.status).toBe(HttpStatus.NOT_FOUND);
      expect(error.errorCode).toBe(ErrorCode.E195);
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it.each([
      OutboundOrderStatus.PENDING_APPROVAL,
      OutboundOrderStatus.PENDING_DELIVERY,
      OutboundOrderStatus.REJECTED,
      OutboundOrderStatus.DELIVERED,
      OutboundOrderStatus.CANCELLED,
    ])('rejects a %s document with 409 E258', async (status) => {
      mockDb.query.outboundOrders.findFirst.mockResolvedValue({ status });

      const error = await errorOf(service.deleteOutboundOrder(outboundOrderId));

      expect(error.status).toBe(HttpStatus.CONFLICT);
      expect(error.errorCode).toBe(ErrorCode.E258);
      expect(mockDb.delete).not.toHaveBeenCalled();
    });

    it('hard-deletes a DRAFT document without a transaction', async () => {
      mockDb.query.outboundOrders.findFirst.mockResolvedValue({
        status: OutboundOrderStatus.DRAFT,
      });

      await service.deleteOutboundOrder(outboundOrderId);

      expect(mockDb.delete).toHaveBeenCalledWith(outboundOrders);
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });
  });

  describe('cancelOutboundOrder', () => {
    it('rejects an unknown document with 404 E195', async () => {
      queueSelects([]);

      const error = await errorOf(service.cancelOutboundOrder(outboundOrderId));

      expect(error.status).toBe(HttpStatus.NOT_FOUND);
      expect(error.errorCode).toBe(ErrorCode.E195);
      expect(tx.update).not.toHaveBeenCalled();
    });

    it.each([
      OutboundOrderStatus.REJECTED,
      OutboundOrderStatus.DELIVERED,
      OutboundOrderStatus.CANCELLED,
    ])(
      'rejects a %s document with 409 E257 and writes nothing',
      async (status) => {
        queueSelects(lockedOutboundOrder(status));

        const error = await errorOf(
          service.cancelOutboundOrder(outboundOrderId),
        );

        expect(error.status).toBe(HttpStatus.CONFLICT);
        expect(error.errorCode).toBe(ErrorCode.E257);
        expect(tx.update).not.toHaveBeenCalled();
      },
    );

    it.each([
      OutboundOrderStatus.DRAFT,
      OutboundOrderStatus.PENDING_APPROVAL,
      OutboundOrderStatus.PENDING_DELIVERY,
    ])('cancels a %s document and its draft issue', async (status) => {
      queueSelects(lockedOutboundOrder(status));

      await service.cancelOutboundOrder(outboundOrderId);

      expect(tx.update.mock.calls.map((call: unknown[]) => call[0])).toEqual([
        outboundOrders,
        inventoryIssues,
      ]);
      expect(
        updatedValues.mock.calls.map((call: unknown[]) => call[0]),
      ).toEqual([
        { status: OutboundOrderStatus.CANCELLED },
        { status: InventoryDocumentStatus.CANCELLED },
      ]);
    });
  });

  describe('getOutboundOrder', () => {
    it('rejects an unknown document with 404 E195', async () => {
      mockDb.query.outboundOrders.findFirst.mockResolvedValue(undefined);

      const error = await errorOf(service.getOutboundOrder(outboundOrderId));

      expect(error.status).toBe(HttpStatus.NOT_FOUND);
      expect(error.errorCode).toBe(ErrorCode.E195);
      expect(mockDb.select).not.toHaveBeenCalled();
    });

    it('returns the linked issue when there is one', async () => {
      mockDb.query.outboundOrders.findFirst.mockResolvedValue({
        id: outboundOrderId,
        code: 'DO-1',
      });
      mockDb.select.mockReturnValue(
        chainable([
          { id: 'issue-id', code: 'PXK-2026-00001', status: 'DRAFT' },
        ]),
      );

      const detail = await service.getOutboundOrder(outboundOrderId);

      expect(detail.inventoryIssue).toEqual({
        id: 'issue-id',
        code: 'PXK-2026-00001',
        status: 'DRAFT',
      });
    });

    it('returns a null issue before the document is approved', async () => {
      mockDb.query.outboundOrders.findFirst.mockResolvedValue({
        id: outboundOrderId,
        code: 'DO-1',
      });
      mockDb.select.mockReturnValue(chainable([]));

      const detail = await service.getOutboundOrder(outboundOrderId);

      expect(detail.inventoryIssue).toBeNull();
    });
  });

  describe('getOutboundOrderItems', () => {
    it('rejects an unknown document with 404 E195 before reading any line', async () => {
      mockDb.query.outboundOrders.findFirst.mockResolvedValue(undefined);

      const error = await errorOf(
        service.getOutboundOrderItems(outboundOrderId),
      );

      expect(error.status).toBe(HttpStatus.NOT_FOUND);
      expect(error.errorCode).toBe(ErrorCode.E195);
      expect(mockDb.select).not.toHaveBeenCalled();
    });
  });
});
