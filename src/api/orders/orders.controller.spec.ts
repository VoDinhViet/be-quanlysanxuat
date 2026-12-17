import { Test } from '@nestjs/testing';
import { vi, type Mock } from 'vitest';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator.js';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator.js';
import { OrdersSummaryService } from './orders-summary.service.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';

// puppeteer chỉ có bản ESM nên spec mock nó thay vì nạp bản thật.
vi.mock('../../templates/pdf-renderer.service.js', () => ({
  PdfRendererService: class PdfRendererService {},
}));

const orderId = 'order-id';
const caller = { userId: 'caller-user-id' } as never;

describe('OrdersController', () => {
  let controller: OrdersController;
  let ordersService: Record<keyof OrdersService, Mock>;
  let ordersSummaryService: Record<keyof OrdersSummaryService, Mock>;

  beforeEach(async () => {
    ordersService = {
      getOrders: vi.fn(),
      getOrderStats: vi.fn(),
      exportOrdersExcel: vi.fn(),
      exportOrderPdf: vi.fn(),
      exportOrdersSummaryPdf: vi.fn(),
      getOrder: vi.fn(),
      getOrderItems: vi.fn(),
      createOrder: vi.fn(),
      updateOrder: vi.fn(),
      updateOrderBuyerPo: vi.fn(),
      approveOrder: vi.fn(),
      rejectOrder: vi.fn(),
      deleteOrder: vi.fn(),
      completeOrder: vi.fn(),
    };
    ordersSummaryService = {
      getOrderValueSummary: vi.fn(),
      getOrderTopValue: vi.fn(),
      getOverdueOrders: vi.fn(),
      getOrderProgress: vi.fn(),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [OrdersController],
      providers: [
        { provide: OrdersService, useValue: ordersService },
        { provide: OrdersSummaryService, useValue: ordersSummaryService },
      ],
    }).compile();
    controller = moduleRef.get(OrdersController);
  });

  it('passes the query to the list, the stats, the exports and the summaries', async () => {
    const query = { q: 'SO' } as never;

    await controller.getOrders(query);
    await controller.getOrderStats();
    await controller.exportOrdersExcel(query);
    await controller.exportOrders(query);
    await controller.getOrderValueSummary(query);
    await controller.getOrderTopValue(query);
    await controller.getOverdueOrders(query);
    await controller.getOrderProgress(query);

    expect(ordersService.getOrders).toHaveBeenCalledWith(query);
    expect(ordersService.getOrderStats).toHaveBeenCalledWith();
    expect(ordersService.exportOrdersExcel).toHaveBeenCalledTimes(2);
    expect(ordersService.exportOrdersExcel).toHaveBeenCalledWith(query);
    expect(ordersSummaryService.getOrderValueSummary).toHaveBeenCalledWith(
      query,
    );
    expect(ordersSummaryService.getOrderTopValue).toHaveBeenCalledWith(query);
    expect(ordersSummaryService.getOverdueOrders).toHaveBeenCalledWith(query);
    expect(ordersSummaryService.getOrderProgress).toHaveBeenCalledWith(query);
  });

  it('passes the caller id to the summary PDF, create and approve', async () => {
    const query = { orderIds: [orderId] } as never;
    const body = { orderDate: new Date() } as never;

    await controller.exportOrdersSummaryPdf(query, caller);
    await controller.createOrder(body, caller);
    await controller.approveOrder(orderId, caller);

    expect(ordersService.exportOrdersSummaryPdf).toHaveBeenCalledWith(
      query,
      'caller-user-id',
    );
    expect(ordersService.createOrder).toHaveBeenCalledWith(
      body,
      'caller-user-id',
    );
    expect(ordersService.approveOrder).toHaveBeenCalledWith(
      orderId,
      'caller-user-id',
    );
  });

  it('passes the caller id and the reason when rejecting', async () => {
    await controller.rejectOrder(orderId, { reason: 'Sai giá' }, caller);

    expect(ordersService.rejectOrder).toHaveBeenCalledWith(
      orderId,
      { reason: 'Sai giá' },
      'caller-user-id',
    );
  });

  it('passes the order id to the detail, items, PDF, update, buyer PO and delete', async () => {
    const body = { note: 'x' } as never;

    await controller.getOrder(orderId);
    await controller.getOrderItems(orderId);
    await controller.exportOrderPdf(orderId);
    await controller.updateOrder(orderId, body);
    await controller.updateOrderBuyerPo(orderId, { buyerPoNo: 'PO-1' });
    await controller.deleteOrder(orderId);

    expect(ordersService.getOrder).toHaveBeenCalledWith(orderId);
    expect(ordersService.getOrderItems).toHaveBeenCalledWith(orderId);
    expect(ordersService.exportOrderPdf).toHaveBeenCalledWith(orderId);
    expect(ordersService.updateOrder).toHaveBeenCalledWith(orderId, body);
    expect(ordersService.updateOrderBuyerPo).toHaveBeenCalledWith(orderId, {
      buyerPoNo: 'PO-1',
    });
    expect(ordersService.deleteOrder).toHaveBeenCalledWith(orderId);
  });

  it.each([
    ['getOrders', ['orders:read']],
    ['getOrderStats', ['orders:read']],
    ['getOrderValueSummary', ['orders:read']],
    ['getOrderTopValue', ['orders:read']],
    ['getOverdueOrders', ['orders:read']],
    ['getOrderProgress', ['orders:read']],
    ['exportOrdersExcel', ['orders:read']],
    ['exportOrders', ['orders:read']],
    ['exportOrdersSummaryPdf', ['orders:read']],
    ['getOrder', ['orders:read']],
    ['exportOrderPdf', ['orders:read']],
    ['getOrderItems', ['orders:read']],
    ['createOrder', ['orders:create']],
    ['updateOrder', ['orders:update']],
    ['updateOrderBuyerPo', ['orders:update']],
    ['approveOrder', ['orders:approve']],
    ['rejectOrder', ['orders:approve']],
    ['deleteOrder', ['orders:delete']],
  ] as const)('guards %s with %j', (handler, permissions) => {
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, OrdersController.prototype[handler]),
    ).toEqual(permissions);
  });

  it.each([
    'getOrders',
    'getOrder',
    'createOrder',
    'approveOrder',
    'deleteOrder',
    'exportOrdersExcel',
  ] as const)('keeps %s behind the JWT guard (not public)', (handler) => {
    expect(
      Reflect.getMetadata(IS_PUBLIC_KEY, OrdersController.prototype[handler]),
    ).toBeUndefined();
  });
});
