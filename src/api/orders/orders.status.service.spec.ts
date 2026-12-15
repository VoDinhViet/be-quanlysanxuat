import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { ErrorCode } from '../../constants/error-code.constant.js';
import { DRIZZLE } from '../../database/database.module.js';
import {
  ItemType,
  OrderItemStatus,
  orders,
  OrderStatus,
} from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { ProductionOrdersService } from '../production-orders/production-orders.service.js';
import { OrdersService } from './orders.service.js';
import { PdfRendererService } from '../../templates/pdf-renderer.service.js';

// `chainable` trả `any` vì không thể kiểu hoá chuỗi vô hạn; ép về `unknown` để lint không báo rò.
const chain = (queryRecords: unknown): unknown => chainable(queryRecords);

// puppeteer chỉ có bản ESM nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class PdfRendererService {},
}));

const orderId = 'order-id';
const approverId = 'approver-user-id';

type Write = { table: unknown; values?: Record<string, unknown> };

const ALL_STATUSES = Object.values(OrderStatus);

describe('OrdersService (status flow)', () => {
  let service: OrdersService;
  let writes: Write[];
  let mockDb: {
    query: {
      orders: { findFirst: Mock };
      productionOrders: { findFirst: Mock };
      orderItems: { findFirst: Mock };
      items: { findMany: Mock };
    };
    update: Mock;
    transaction: Mock;
  };
  let productionOrdersService: {
    getInitialPlanItems: Mock;
    seedPlan: Mock;
  };
  let updateReturns: unknown[];
  let transactionDb: Record<string, Mock>;

  const storedStatus = (status: OrderStatus) =>
    mockDb.query.orders.findFirst.mockResolvedValue({
      id: orderId,
      status,
      currency: 'VND',
      customerId: null,
    });

  const updateStatement = (table: unknown) => ({
    set: vi.fn((values: Record<string, unknown>) => {
      writes.push({ table, values });
      return chain(updateReturns);
    }),
  });

  beforeEach(async () => {
    writes = [];
    updateReturns = [{ id: orderId }];
    productionOrdersService = {
      getInitialPlanItems: vi.fn().mockResolvedValue([{ itemId: 'item' }]),
      seedPlan: vi.fn().mockResolvedValue(undefined),
    };
    mockDb = {
      query: {
        orders: { findFirst: vi.fn() },
        productionOrders: { findFirst: vi.fn() },
        orderItems: { findFirst: vi.fn().mockResolvedValue({ id: 'line' }) },
        items: {
          findMany: vi
            .fn()
            .mockResolvedValue([{ id: 'item', type: ItemType.FG }]),
        },
      },
      update: vi.fn(updateStatement),
      transaction: vi.fn((callback: (tx: unknown) => Promise<unknown>) => {
        transactionDb = {
          update: vi.fn(updateStatement),
          delete: vi.fn(() => ({
            where: vi.fn(() => chain(undefined)),
          })),
          insert: vi.fn(() => ({ values: vi.fn(() => chain([])) })),
          execute: vi
            .fn()
            .mockResolvedValueOnce(undefined)
            .mockResolvedValueOnce([
              {
                subtotal: '0',
                discount_amount: '0',
                status: OrderStatus.DRAFT,
              },
            ]),
        };
        return callback(transactionDb);
      }),
    };
    mockDb.query.productionOrders.findFirst.mockResolvedValue(undefined);

    const moduleRef = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: DRIZZLE, useValue: mockDb },
        {
          provide: FilesService,
          useValue: { linkFiles: vi.fn().mockResolvedValue(undefined) },
        },
        { provide: ProductionOrdersService, useValue: productionOrdersService },
        { provide: PdfRendererService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(OrdersService);
  });

  describe('updateOrder status transitions', () => {
    // Nguồn hợp lệ của từng trạng thái đích mà PATCH được đặt (đã trừ những nguồn bị khoá sửa).
    const allowedSources: Partial<Record<OrderStatus, OrderStatus[]>> = {
      [OrderStatus.PENDING_CONFIRMATION]: [
        OrderStatus.DRAFT,
        OrderStatus.REJECTED,
      ],
      [OrderStatus.DRAFT]: [OrderStatus.REJECTED],
      [OrderStatus.CANCELLED]: [
        OrderStatus.DRAFT,
        OrderStatus.REJECTED,
        OrderStatus.AWAITING_PRODUCTION,
        OrderStatus.IN_PROGRESS,
      ],
    };
    const lockedSources = [
      OrderStatus.PENDING_CONFIRMATION,
      OrderStatus.COMPLETED,
      OrderStatus.CANCELLED,
    ];
    const transitions = ALL_STATUSES.flatMap((current) =>
      ALL_STATUSES.filter(
        (requested) =>
          requested !== current && !lockedSources.includes(current),
      ).map(
        (requested) =>
          [
            current,
            requested,
            allowedSources[requested]?.includes(current) ?? false,
          ] as const,
      ),
    );

    it.each(transitions)(
      'PATCH %s -> %s is allowed: %s',
      async (current, requested, allowed) => {
        storedStatus(current);

        const attempt = service.updateOrder(orderId, {
          status: requested,
        });

        if (allowed) {
          await expect(attempt).resolves.toBeUndefined();
          expect(writes[0].values).toMatchObject({ status: requested });
        } else {
          await expect(attempt).rejects.toMatchObject({
            status: HttpStatus.BAD_REQUEST,
            response: { errorCode: ErrorCode.E075 },
          });
          expect(mockDb.transaction).not.toHaveBeenCalled();
        }
      },
    );

    it.each(ALL_STATUSES.filter((status) => !lockedSources.includes(status)))(
      'PATCH %s -> same status passes the transition check',
      async (current) => {
        storedStatus(current);

        await expect(
          service.updateOrder(orderId, { status: current }),
        ).resolves.toBeUndefined();
      },
    );

    it.each([OrderStatus.COMPLETED, OrderStatus.CANCELLED] as const)(
      'locks a %s order against any PATCH with 409 E065',
      async (current) => {
        storedStatus(current);

        await expect(
          service.updateOrder(orderId, { note: 'x' }),
        ).rejects.toMatchObject({
          status: HttpStatus.CONFLICT,
          response: { errorCode: ErrorCode.E065 },
        });
        expect(mockDb.transaction).not.toHaveBeenCalled();
      },
    );

    it('locks a PENDING_CONFIRMATION order against any PATCH with 409 E090', async () => {
      storedStatus(OrderStatus.PENDING_CONFIRMATION);

      await expect(
        service.updateOrder(orderId, {
          status: OrderStatus.CANCELLED,
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E090 },
      });
    });

    it('reports the lock (E065) before the transition error (E075) on a completed order', async () => {
      storedStatus(OrderStatus.COMPLETED);

      await expect(
        service.updateOrder(orderId, {
          status: OrderStatus.IN_PROGRESS,
        }),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E065 } });
    });

    it('sends a REJECTED order back to DRAFT when it is edited without a status', async () => {
      storedStatus(OrderStatus.REJECTED);

      await service.updateOrder(orderId, { note: 'sửa lại' });

      expect(writes[0].values).toMatchObject({ status: OrderStatus.DRAFT });
    });

    it('applies the status the caller sent to an edited REJECTED order instead of DRAFT', async () => {
      storedStatus(OrderStatus.REJECTED);

      await service.updateOrder(orderId, {
        status: OrderStatus.PENDING_CONFIRMATION,
      });

      expect(writes[0].values).toMatchObject({
        status: OrderStatus.PENDING_CONFIRMATION,
      });
    });

    it('rejects submitting an order with no stored lines with 422 E066 and writes nothing', async () => {
      storedStatus(OrderStatus.DRAFT);
      mockDb.query.orderItems.findFirst.mockResolvedValue(undefined);

      await expect(
        service.updateOrder(orderId, {
          status: OrderStatus.PENDING_CONFIRMATION,
        }),
      ).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        response: { errorCode: ErrorCode.E066 },
      });
      expect(writes).toHaveLength(0);
    });

    it('rejects submitting with items that are all cancelled lines with 422 E066', async () => {
      storedStatus(OrderStatus.DRAFT);

      await expect(
        service.updateOrder(orderId, {
          status: OrderStatus.PENDING_CONFIRMATION,
          items: [
            { itemId: 'item', quantity: 1, status: OrderItemStatus.CANCELLED },
          ],
        }),
      ).rejects.toMatchObject({ response: { errorCode: ErrorCode.E066 } });
      expect(writes).toHaveLength(0);
    });

    it('keeps the status of a DRAFT order edited without a status', async () => {
      storedStatus(OrderStatus.DRAFT);

      await service.updateOrder(orderId, { note: 'x' });

      expect(writes[0].values).not.toHaveProperty('status');
    });
  });

  describe('approveOrder', () => {
    it('moves a PENDING_CONFIRMATION order to AWAITING_PRODUCTION with the approver and seeds the plan', async () => {
      storedStatus(OrderStatus.PENDING_CONFIRMATION);

      await service.approveOrder(orderId, approverId);

      expect(writes[0].table).toBe(orders);
      expect(writes[0].values).toMatchObject({
        status: OrderStatus.AWAITING_PRODUCTION,
        approvedBy: approverId,
      });
      expect(writes[0].values?.approvedAt).toBeInstanceOf(Date);
      expect(productionOrdersService.seedPlan).toHaveBeenCalledWith(
        transactionDb,
        orderId,
        [{ itemId: 'item' }],
        approverId,
      );
    });

    it('rejects approving an order with no lines with 422 E066 and plans nothing', async () => {
      storedStatus(OrderStatus.PENDING_CONFIRMATION);
      productionOrdersService.getInitialPlanItems.mockResolvedValue([]);

      await expect(
        service.approveOrder(orderId, approverId),
      ).rejects.toMatchObject({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        response: { errorCode: ErrorCode.E066 },
      });
      expect(productionOrdersService.seedPlan).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it.each(
      ALL_STATUSES.filter(
        (status) => status !== OrderStatus.PENDING_CONFIRMATION,
      ),
    )(
      'rejects approving a %s order with 409 E074 and plans nothing',
      async (status) => {
        storedStatus(status);

        await expect(
          service.approveOrder(orderId, approverId),
        ).rejects.toMatchObject({
          status: HttpStatus.CONFLICT,
          response: { errorCode: ErrorCode.E074 },
        });
        expect(
          productionOrdersService.getInitialPlanItems,
        ).not.toHaveBeenCalled();
        expect(mockDb.transaction).not.toHaveBeenCalled();
      },
    );

    it('rejects an unknown order with 404 E057', async () => {
      mockDb.query.orders.findFirst.mockResolvedValue(undefined);

      await expect(
        service.approveOrder(orderId, approverId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E057 },
      });
    });

    it('rejects with 409 E080 when a production order already exists, before planning', async () => {
      storedStatus(OrderStatus.PENDING_CONFIRMATION);
      mockDb.query.productionOrders.findFirst.mockResolvedValue({ id: 'lsx' });

      await expect(
        service.approveOrder(orderId, approverId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E080 },
      });
      expect(
        productionOrdersService.getInitialPlanItems,
      ).not.toHaveBeenCalled();
      expect(mockDb.transaction).not.toHaveBeenCalled();
    });

    it('loses the race with 409 E074 and does not seed the plan when another approver won', async () => {
      storedStatus(OrderStatus.PENDING_CONFIRMATION);
      updateReturns = [];

      await expect(
        service.approveOrder(orderId, approverId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E074 },
      });
      expect(productionOrdersService.seedPlan).not.toHaveBeenCalled();
    });

    it('propagates a seedPlan failure so the transaction stops the transaction so the status change is not committed', async () => {
      storedStatus(OrderStatus.PENDING_CONFIRMATION);
      productionOrdersService.seedPlan.mockRejectedValue(new Error('boom'));

      await expect(service.approveOrder(orderId, approverId)).rejects.toThrow(
        'boom',
      );
    });
  });

  describe('rejectOrder', () => {
    it('moves a PENDING_CONFIRMATION order to REJECTED with who, when and why', async () => {
      storedStatus(OrderStatus.PENDING_CONFIRMATION);

      await service.rejectOrder(orderId, { reason: 'Sai giá' }, approverId);

      expect(writes[0].values).toMatchObject({
        status: OrderStatus.REJECTED,
        rejectedBy: approverId,
        rejectionReason: 'Sai giá',
      });
      expect(writes[0].values?.rejectedAt).toBeInstanceOf(Date);
    });

    it.each(
      ALL_STATUSES.filter(
        (status) => status !== OrderStatus.PENDING_CONFIRMATION,
      ),
    )('rejects rejecting a %s order with 409 E074', async (status) => {
      storedStatus(status);

      await expect(
        service.rejectOrder(orderId, { reason: 'x' }, approverId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E074 },
      });
      expect(writes).toHaveLength(0);
    });

    it('rejects an unknown order with 404 E057', async () => {
      mockDb.query.orders.findFirst.mockResolvedValue(undefined);

      await expect(
        service.rejectOrder(orderId, { reason: 'x' }, approverId),
      ).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E057 },
      });
    });

    it('loses the race with 409 E074 when the order left PENDING_CONFIRMATION in between', async () => {
      storedStatus(OrderStatus.PENDING_CONFIRMATION);
      updateReturns = [];

      await expect(
        service.rejectOrder(orderId, { reason: 'x' }, approverId),
      ).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E074 },
      });
    });
  });

  describe('deleteOrder', () => {
    it.each([OrderStatus.DRAFT, OrderStatus.REJECTED] as const)(
      'soft deletes a %s order',
      async (status) => {
        storedStatus(status);

        await service.deleteOrder(orderId);

        expect(writes[0].table).toBe(orders);
        expect(writes[0].values?.deletedAt).toBeInstanceOf(Date);
      },
    );

    it.each(
      ALL_STATUSES.filter(
        (status) =>
          status !== OrderStatus.DRAFT && status !== OrderStatus.REJECTED,
      ),
    )('refuses to delete a %s order with 409 E264', async (status) => {
      storedStatus(status);

      await expect(service.deleteOrder(orderId)).rejects.toMatchObject({
        status: HttpStatus.CONFLICT,
        response: { errorCode: ErrorCode.E264 },
      });
      expect(writes).toHaveLength(0);
    });

    it('rejects an unknown order with 404 E057', async () => {
      mockDb.query.orders.findFirst.mockResolvedValue(undefined);

      await expect(service.deleteOrder(orderId)).rejects.toMatchObject({
        status: HttpStatus.NOT_FOUND,
        response: { errorCode: ErrorCode.E057 },
      });
    });
  });
});
