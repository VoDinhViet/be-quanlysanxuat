import { HttpStatus } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import {
  Currency,
  ItemType,
  OrderDiscountType,
  orderFiles,
  orderItems,
  orders,
  OrderStatus,
  productionOrders,
  ProductionOrderStatus,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { ProductionOrdersService } from '../production-orders/production-orders.service.js';
import { OrdersService } from './orders.service.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';
import { generateDocumentCode } from '../../common/utils/document-sequence.js';

const chain = (queryRecords: unknown): unknown => chainable(queryRecords);

vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class PdfRendererService {},
}));
vi.mock('../../common/utils/document-sequence.js', async () => ({
  ...(await vi.importActual<object>('../../common/utils/document-sequence.js')),
  generateDocumentCode: vi.fn(),
}));

const orderId = 'order-id';
const userId = 'caller-user-id';
const partnerId = 'partner-id';
const itemId = 'item-id';

type Write = {
  operation: 'insert' | 'update' | 'delete';
  table: unknown;
  values?: Record<string, unknown> | Record<string, unknown>[];
};

describe('OrdersService (create, update, delete)', () => {
  let service: OrdersService;
  let writes: Write[];
  let mockDb: {
    query: {
      orders: { findFirst: Mock };
      businessPartners: { findFirst: Mock };
      partnerPeople: { findFirst: Mock };
      users: { findFirst: Mock };
      items: { findMany: Mock };
      productionOrders: { findFirst: Mock };
    };
    select: Mock;
    update: Mock;
    transaction: Mock;
  };
  let transaction: { execute: Mock };
  let lockedProductionOrders: { status: ProductionOrderStatus }[];
  let filesService: { linkFiles: Mock };

  const record = (operation: Write['operation'], table: unknown) => ({
    values: vi.fn((values: Write['values']) => {
      writes.push({ operation, table, values });
      return chain([{ id: orderId }]);
    }),
    set: vi.fn((values: Write['values']) => {
      writes.push({ operation, table, values });
      return chain(undefined);
    }),
    where: vi.fn(() => {
      writes.push({ operation, table });
      return chain(undefined);
    }),
  });

  const writesTo = (table: unknown, operation: Write['operation']) =>
    writes.filter(
      (write) => write.table === table && write.operation === operation,
    );

  const totalsReturned = (
    subtotal: string,
    discountAmount: string,
    status: OrderStatus = OrderStatus.DRAFT,
  ) =>
    transaction.execute
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce([
        { subtotal, discount_amount: discountAmount, status },
      ]);

  const readOrderRow = () => ({
    id: orderId,
    code: 'SO0042',
    partner: null,
    partnerPerson: null,
    orderDate: new Date('2026-11-30'),
    dueDate: null,
    buyerPoNo: null,
    consigneeAddress: null,
    paymentTerm: null,
    currency: Currency.VND,
    exchangeRate: 1,
    status: OrderStatus.DRAFT,
    approvedAt: null,
    rejectedAt: null,
    rejectionReason: null,
    completedAt: null,
    completionReason: null,
    subtotal: 100,
    discountType: OrderDiscountType.PERCENT,
    discountValue: 0,
    discountAmount: 0,
    vatPercent: 0,
    vatAmount: 0,
    shippingFee: 0,
    total: 100,
    note: null,
    internalNote: null,
    createdAt: new Date('2026-11-30'),
    updatedAt: new Date('2026-11-30'),
    assignedUser: null,
    approverBy: null,
    rejecterBy: null,
    creatorBy: null,
    totalVnd: 100,
    expired: false,
    isProductionCompleted: false,
  });

  const storedOrder = (overrides: Record<string, unknown> = {}) => ({
    id: orderId,
    status: OrderStatus.DRAFT,
    currency: Currency.VND,
    partnerId,
    orderDate: new Date('2026-11-30'),
    dueDate: new Date('2026-12-30'),
    ...overrides,
  });

  beforeEach(async () => {
    writes = [];
    transaction = { execute: vi.fn() };
    lockedProductionOrders = [];
    const transactionDb = {
      ...transaction,
      select: vi.fn(() => chain(lockedProductionOrders)),
      insert: vi.fn((table: unknown) => record('insert', table)),
      update: vi.fn((table: unknown) => record('update', table)),
      delete: vi.fn((table: unknown) => record('delete', table)),
    };
    mockDb = {
      query: {
        orders: { findFirst: vi.fn() },
        businessPartners: { findFirst: vi.fn() },
        partnerPeople: { findFirst: vi.fn() },
        users: { findFirst: vi.fn() },
        items: { findMany: vi.fn() },
        productionOrders: { findFirst: vi.fn() },
      },
      select: vi.fn(),
      update: vi.fn((table: unknown) => record('update', table)),
      transaction: vi.fn((callback: (tx: unknown) => Promise<unknown>) =>
        callback(transactionDb),
      ),
    };
    transaction.execute = transactionDb.execute;
    filesService = { linkFiles: vi.fn().mockResolvedValue(undefined) };
    (generateDocumentCode as Mock).mockResolvedValue('SO0042');

    const moduleRef = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: FilesService, useValue: filesService },
        { provide: ProductionOrdersService, useValue: {} },
        { provide: PdfRendererService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(OrdersService);
  });

  describe('createOrder', () => {
    const newOrder = {
      orderDate: new Date('2026-11-30'),
      dueDate: new Date('2026-12-30'),
    };

    beforeEach(() => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue({
        id: partnerId,
      });
      mockDb.query.items.findMany.mockResolvedValue([
        { id: itemId, type: ItemType.FG },
      ]);
      totalsReturned('100.00', '0.00');
      mockDb.select
        .mockReturnValueOnce(chain([readOrderRow()]))
        .mockReturnValueOnce(chain([]));
    });

    it('rejects a due date before the order date with 422 E339 and writes nothing', async () => {
      await expect(
        service.createOrder(
          { ...newOrder, dueDate: new Date('2026-11-01') },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        response: { errorCode: ErrorCode.E339 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('accepts a due date on the order date', async () => {
      await service.createOrder(
        { ...newOrder, dueDate: newOrder.orderDate },
        userId,
      );

      expect(writesTo(orders, 'insert')).toHaveLength(1);
    });

    it('inserts the order with a generated code, DRAFT status and the caller as creator', async () => {
      await service.createOrder(newOrder, userId);

      const [insertOrder] = writesTo(orders, 'insert');
      expect(insertOrder.values).toMatchObject({
        code: 'SO0042',
        status: OrderStatus.DRAFT,
        createdBy: userId,
        assignedUserId: userId,
      });
    });

    it('keeps the sales staff the caller chose instead of defaulting to the caller', async () => {
      mockDb.query.users.findFirst.mockResolvedValue({ id: 'sales-user-id' });

      await service.createOrder(
        { ...newOrder, assignedUserId: 'sales-user-id' },
        userId,
      );

      const [insertOrder] = writesTo(orders, 'insert');
      expect(insertOrder.values).toMatchObject({
        assignedUserId: 'sales-user-id',
      });
    });

    it('forces the exchange rate of a VND order to 1 whatever the partner sent', async () => {
      await service.createOrder(
        { ...newOrder, currency: Currency.VND, exchangeRate: 25000 },
        userId,
      );

      const [insertOrder] = writesTo(orders, 'insert');
      expect(insertOrder.values).toMatchObject({ exchangeRate: 1 });
    });

    it('defaults to VND with rate 1 when no currency is sent', async () => {
      await service.createOrder({ ...newOrder, exchangeRate: 3 }, userId);

      const [insertOrder] = writesTo(orders, 'insert');
      expect(insertOrder.values).toMatchObject({ exchangeRate: 1 });
    });

    it('keeps the exchange rate of a foreign currency order', async () => {
      await service.createOrder(
        { ...newOrder, currency: Currency.USD, exchangeRate: 25000 },
        userId,
      );

      const [insertOrder] = writesTo(orders, 'insert');
      expect(insertOrder.values).toMatchObject({ exchangeRate: 25000 });
    });

    it('inserts the lines and the attachments with the new order id and recalculates in the same transaction', async () => {
      await service.createOrder(
        {
          ...newOrder,
          items: [{ itemId, quantity: 2, unitPrice: 50 }],
          fileIds: ['file-1', 'file-2'],
        },
        userId,
      );

      expect(mockDb.transaction).toHaveBeenCalledTimes(1);
      expect(writesTo(orderItems, 'insert')[0].values).toEqual([
        { itemId, quantity: 2, unitPrice: 50, orderId },
      ]);
      expect(writesTo(orderFiles, 'insert')[0].values).toEqual([
        { orderId, fileId: 'file-1' },
        { orderId, fileId: 'file-2' },
      ]);
      expect(transaction.execute).toHaveBeenCalledTimes(2);
      expect(filesService.linkFiles).toHaveBeenCalledWith(['file-1', 'file-2']);
    });

    it('does not insert lines or attachments when none are sent', async () => {
      await service.createOrder(newOrder, userId);

      expect(writesTo(orderItems, 'insert')).toHaveLength(0);
      expect(writesTo(orderFiles, 'insert')).toHaveLength(0);
    });

    it('accepts the same item on several lines', async () => {
      await service.createOrder(
        {
          ...newOrder,
          items: [
            { itemId, quantity: 1 },
            { itemId, quantity: 2 },
          ],
        },
        userId,
      );

      expect(writesTo(orderItems, 'insert')[0].values).toHaveLength(2);
    });

    it('rejects a missing partner with 404 E059 before anything is written', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createOrder({ ...newOrder, partnerId }, userId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E059 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
      expect(filesService.linkFiles).not.toHaveBeenCalled();
    });

    it('checks the partner before the contact', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createOrder(
          { ...newOrder, partnerId, partnerPersonId: 'partner-person-id' },
          userId,
        ),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E059 } });
      expect(mockDb.query.partnerPeople.findFirst).not.toHaveBeenCalled();
    });

    it('rejects a contact that does not belong to the partner with 422 E275', async () => {
      mockDb.query.partnerPeople.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createOrder(
          { ...newOrder, partnerId, partnerPersonId: 'partner-person-id' },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        response: { errorCode: ErrorCode.E275 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a contact on an order without a partner with 422 E275', async () => {
      await expect(
        service.createOrder(
          { ...newOrder, partnerPersonId: 'partner-person-id' },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        response: { errorCode: ErrorCode.E275 },
      });
      expect(mockDb.query.partnerPeople.findFirst).not.toHaveBeenCalled();
    });

    it('rejects a missing sales staff with 404 E060', async () => {
      mockDb.query.users.findFirst.mockResolvedValue(undefined);

      await expect(
        service.createOrder(
          { ...newOrder, assignedUserId: 'ghost-user-id' },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E060 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a line whose item is not a finished good with 400 E341', async () => {
      mockDb.query.items.findMany.mockResolvedValue([
        { id: itemId, type: ItemType.SUPPLY },
      ]);

      await expect(
        service.createOrder(
          { ...newOrder, items: [{ itemId, quantity: 1 }] },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.BAD_REQUEST,
        response: { errorCode: ErrorCode.E341 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a missing item with 404 E061', async () => {
      mockDb.query.items.findMany.mockResolvedValue([]);

      await expect(
        service.createOrder(
          { ...newOrder, items: [{ itemId, quantity: 1 }] },
          userId,
        ),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E061 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each([OrderStatus.AWAITING_PRODUCTION, OrderStatus.REJECTED] as const)(
      'rejects creating an order straight in %s with 400 E075 before linking files',
      async (status) => {
        await expect(
          service.createOrder(
            { ...newOrder, status, fileIds: ['file-1'] },
            userId,
          ),
        ).rejects.toMatchObject({
          status: HttpStatus.BAD_REQUEST,
          response: { errorCode: ErrorCode.E075 },
        });
        expect(filesService.linkFiles).not.toHaveBeenCalled();
        expect(mockDb.transaction).not.toHaveBeenCalled();
      },
    );

    it.each([
      OrderStatus.DRAFT,
      OrderStatus.PENDING_CONFIRMATION,
      OrderStatus.IN_PROGRESS,
      OrderStatus.COMPLETED,
      OrderStatus.CANCELLED,
    ] as const)('lets a new order start in %s', async (status) => {
      await service.createOrder({ ...newOrder, status }, userId);

      expect(writesTo(orders, 'insert')[0].values).toMatchObject({ status });
    });

    it('rejects a discount larger than the subtotal with 422 E327', async () => {
      transaction.execute.mockReset();
      totalsReturned('100.00', '100.01');

      await expect(service.createOrder(newOrder, userId)).rejects.toMatchObject(
        {
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          response: { errorCode: ErrorCode.E327 },
        },
      );
    });

    it('accepts a discount equal to the subtotal', async () => {
      transaction.execute.mockReset();
      totalsReturned('100.00', '100.00');

      await expect(
        service.createOrder(newOrder, userId),
      ).resolves.toBeDefined();
    });
  });

  describe('updateOrder', () => {
    beforeEach(() => {
      mockDb.query.orders.findFirst.mockResolvedValue(storedOrder());
      mockDb.query.businessPartners.findFirst.mockResolvedValue({
        id: partnerId,
      });
      mockDb.query.items.findMany.mockResolvedValue([
        { id: itemId, type: ItemType.FG },
      ]);
      mockDb.query.productionOrders.findFirst.mockResolvedValue(undefined);
      totalsReturned('100.00', '0.00');
    });

    it('rejects an unknown order with 404 E057 and writes nothing', async () => {
      mockDb.query.orders.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateOrder(orderId, { note: 'x' }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E057 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a new due date before the stored order date with 422 E339', async () => {
      await expect(
        service.updateOrder(orderId, { dueDate: new Date('2026-11-01') }),
      ).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        response: { errorCode: ErrorCode.E339 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('rejects a new order date after the stored due date with 422 E339', async () => {
      await expect(
        service.updateOrder(orderId, { orderDate: new Date('2027-01-15') }),
      ).rejects.toMatchObject({
        response: { errorCode: ErrorCode.E339 },
      });
    });

    it('does not compare the dates when the request touches neither', async () => {
      mockDb.query.orders.findFirst.mockResolvedValue(
        storedOrder({ dueDate: new Date('2026-01-01') }),
      );

      await service.updateOrder(orderId, { shippingFee: 5 });

      expect(writesTo(orders, 'update')).toHaveLength(1);
    });

    it('updates the header and recalculates the totals even when no line is sent', async () => {
      await service.updateOrder(orderId, { shippingFee: 5 });

      expect(writesTo(orders, 'update')[0].values).toMatchObject({
        shippingFee: 5,
      });
      expect(writesTo(orderItems, 'delete')).toHaveLength(0);
      expect(transaction.execute).toHaveBeenCalledTimes(2);
    });

    it('replaces every line when items are sent', async () => {
      await service.updateOrder(orderId, {
        items: [{ itemId, quantity: 4 }],
      });

      expect(writesTo(orderItems, 'delete')).toHaveLength(1);
      expect(writesTo(orderItems, 'insert')[0].values).toEqual([
        { itemId, quantity: 4, orderId },
      ]);
    });

    it('clears every line when an empty items list is sent', async () => {
      await service.updateOrder(orderId, { items: [] });

      expect(writesTo(orderItems, 'delete')).toHaveLength(1);
      expect(writesTo(orderItems, 'insert')).toHaveLength(0);
    });

    it('replaces the attachments only when fileIds are sent', async () => {
      await service.updateOrder(orderId, { fileIds: ['file-1'] });

      expect(writesTo(orderFiles, 'delete')).toHaveLength(1);
      expect(writesTo(orderFiles, 'insert')[0].values).toEqual([
        { orderId, fileId: 'file-1' },
      ]);
    });

    it('leaves the attachments alone when fileIds are not sent', async () => {
      await service.updateOrder(orderId, { note: 'x' });

      expect(writesTo(orderFiles, 'delete')).toHaveLength(0);
    });

    it('rejects an order that already has a production order when items are sent with 409 E080', async () => {
      mockDb.query.productionOrders.findFirst.mockResolvedValue({ id: 'lsx' });

      await expect(
        service.updateOrder(orderId, {
          items: [{ itemId, quantity: 1 }],
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E080 },
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('does not look for a production order when no items are sent', async () => {
      await service.updateOrder(orderId, { note: 'x' });

      expect(mockDb.query.productionOrders.findFirst).not.toHaveBeenCalled();
    });

    it('rejects a missing partner with 404 E059', async () => {
      mockDb.query.businessPartners.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateOrder(orderId, { partnerId: 'other-partner' }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E059 },
      });
    });

    it('checks the contact against the stored partner when the partner is not changed', async () => {
      mockDb.query.partnerPeople.findFirst.mockResolvedValue({ id: 'c' });

      await service.updateOrder(orderId, {
        partnerPersonId: 'partner-person-id',
      });

      expect(mockDb.query.partnerPeople.findFirst).toHaveBeenCalledTimes(1);
    });

    it('rejects a contact of another partner with 422 E275', async () => {
      mockDb.query.partnerPeople.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateOrder(orderId, {
          partnerPersonId: 'partner-person-id',
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        response: { errorCode: ErrorCode.E275 },
      });
    });

    it('rejects a contact on an order with no partner with 422 E275', async () => {
      mockDb.query.orders.findFirst.mockResolvedValue(
        storedOrder({ partnerId: null }),
      );

      await expect(
        service.updateOrder(orderId, {
          partnerPersonId: 'partner-person-id',
        }),
      ).rejects.toMatchObject({
        response: { errorCode: ErrorCode.E275 },
      });
    });

    it('rejects a missing sales staff with 404 E060', async () => {
      mockDb.query.users.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateOrder(orderId, { assignedUserId: 'ghost' }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E060 },
      });
    });

    it('rejects a missing item with 404 E061', async () => {
      mockDb.query.items.findMany.mockResolvedValue([]);

      await expect(
        service.updateOrder(orderId, {
          items: [{ itemId, quantity: 1 }],
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E061 },
      });
    });

    it('clears the contact when the partner changes and no new contact is chosen', async () => {
      await service.updateOrder(orderId, { partnerId: 'other-partner' });

      expect(writesTo(orders, 'update')[0].values).toMatchObject({
        partnerPersonId: null,
      });
    });

    it('keeps the contact when the partner is sent unchanged', async () => {
      await service.updateOrder(orderId, { partnerId });

      expect(writesTo(orders, 'update')[0].values).not.toHaveProperty(
        'partnerPersonId',
      );
    });

    it('forces the rate to 1 when the stored currency is VND and the request leaves the currency alone', async () => {
      await service.updateOrder(orderId, { exchangeRate: 9 });

      expect(writesTo(orders, 'update')[0].values).toMatchObject({
        exchangeRate: 1,
      });
    });

    it('keeps the rate when the stored currency is foreign', async () => {
      mockDb.query.orders.findFirst.mockResolvedValue(
        storedOrder({ currency: Currency.USD }),
      );

      await service.updateOrder(orderId, { exchangeRate: 25000 });

      expect(writesTo(orders, 'update')[0].values).toMatchObject({
        exchangeRate: 25000,
      });
    });

    it('rejects a discount larger than the subtotal with 422 E327', async () => {
      transaction.execute.mockReset();
      totalsReturned('50.00', '60.00');

      await expect(
        service.updateOrder(orderId, {
          discountType: OrderDiscountType.AMOUNT,
          discountValue: 60,
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        response: { errorCode: ErrorCode.E327 },
      });
    });

    it('still lets a cancelled order through when its stale discount exceeds the subtotal', async () => {
      transaction.execute.mockReset();
      totalsReturned('50.00', '60.00', OrderStatus.CANCELLED);

      await expect(
        service.updateOrder(orderId, {
          status: OrderStatus.CANCELLED,
        }),
      ).resolves.toBeUndefined();
    });
  });

  describe('updateOrderBuyerPo', () => {
    it('writes only the buyer PO number', async () => {
      mockDb.query.orders.findFirst.mockResolvedValue(
        storedOrder({ status: OrderStatus.IN_PROGRESS }),
      );

      await service.updateOrderBuyerPo(orderId, { buyerPoNo: 'PO-9' });

      expect(writesTo(orders, 'update')[0].values).toEqual({
        buyerPoNo: 'PO-9',
      });
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('works on an approved order', async () => {
      mockDb.query.orders.findFirst.mockResolvedValue(
        storedOrder({ status: OrderStatus.AWAITING_PRODUCTION }),
      );

      await expect(
        service.updateOrderBuyerPo(orderId, { buyerPoNo: 'PO-9' }),
      ).resolves.toBeUndefined();
    });

    it('rejects an unknown order with 404 E057', async () => {
      mockDb.query.orders.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateOrderBuyerPo(orderId, { buyerPoNo: 'PO-9' }),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E057 },
      });
    });

    it.each([OrderStatus.COMPLETED, OrderStatus.CANCELLED] as const)(
      'rejects a %s order with 409 E065 and writes nothing',
      async (status) => {
        mockDb.query.orders.findFirst.mockResolvedValue(
          storedOrder({ status }),
        );

        await expect(
          service.updateOrderBuyerPo(orderId, { buyerPoNo: 'PO-9' }),
        ).rejects.toMatchObject({
          status: HttpStatus.CONFLICT,
          response: { errorCode: ErrorCode.E065 },
        });
        expect(writes).toHaveLength(0);
      },
    );

    it('rejects a PENDING_CONFIRMATION order with 409 E090 and writes nothing', async () => {
      mockDb.query.orders.findFirst.mockResolvedValue(
        storedOrder({ status: OrderStatus.PENDING_CONFIRMATION }),
      );

      await expect(
        service.updateOrderBuyerPo(orderId, { buyerPoNo: 'PO-9' }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E090 },
      });
      expect(writes).toHaveLength(0);
    });
  });

  describe('getOrders', () => {
    it.each([true, false])(
      'tells for each order whether its production is completed (%s)',
      async (isProductionCompleted) => {
        mockDb.select
          .mockReturnValueOnce(
            chain([
              {
                ...readOrderRow(),
                status: OrderStatus.IN_PROGRESS,
                isProductionCompleted,
              },
            ]),
          )
          .mockReturnValueOnce(chain([{ total: 1 }]));

        const page = await service.getOrders({ limit: 10, page: 1 } as never);

        expect(mockDb.select.mock.calls[0][0]).toHaveProperty(
          'isProductionCompleted',
        );
        expect(page.data[0]).toMatchObject({
          status: OrderStatus.IN_PROGRESS,
          isProductionCompleted,
        });
      },
    );
  });

  describe('getOrder', () => {
    it('rejects an unknown order with 404 E057', async () => {
      mockDb.select
        .mockReturnValueOnce(chain([]))
        .mockReturnValueOnce(chain([]));

      await expect(service.getOrder(orderId)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E057 },
      });
    });

    it.each([true, false])(
      'tells whether every production order is completed (%s)',
      async (isProductionCompleted) => {
        mockDb.select
          .mockReturnValueOnce(
            chain([
              {
                ...readOrderRow(),
                status: OrderStatus.IN_PROGRESS,
                isProductionCompleted,
              },
            ]),
          )
          .mockReturnValueOnce(chain([]));

        await expect(service.getOrder(orderId)).resolves.toMatchObject({
          status: OrderStatus.IN_PROGRESS,
          isProductionCompleted,
        });
      },
    );
  });

  describe('getOrderItems', () => {
    it('rejects an unknown order with 404 E057 before reading the lines', async () => {
      mockDb.query.orders.findFirst.mockResolvedValue(undefined);

      await expect(service.getOrderItems(orderId)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E057 },
      });
      expect(mockDb.select).not.toHaveBeenCalled();
    });
  });

  describe('cancelling through updateOrder', () => {
    beforeEach(() => {
      mockDb.query.orders.findFirst.mockResolvedValue(storedOrder());
      totalsReturned('0.00', '0.00', OrderStatus.CANCELLED);
    });

    it('deletes a pending production order in the same transaction', async () => {
      mockDb.query.productionOrders.findFirst.mockResolvedValue(undefined);

      await service.updateOrder(orderId, {
        status: OrderStatus.CANCELLED,
      });

      expect(writesTo(productionOrders, 'delete')).toHaveLength(1);
      expect(writesTo(orders, 'update')[0].values).toMatchObject({
        status: OrderStatus.CANCELLED,
      });
    });

    it('rejects the cancel with 409 E236 when the production order is approved and writes nothing', async () => {
      lockedProductionOrders = [{ status: ProductionOrderStatus.APPROVED }];

      await expect(
        service.updateOrder(orderId, {
          status: OrderStatus.CANCELLED,
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E236 },
      });
      expect(writes).toHaveLength(0);
    });
  });
});
