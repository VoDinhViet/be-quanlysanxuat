import { Test } from '@nestjs/testing';

import { IS_PUBLIC_KEY } from '../../decorators/public.decorator';
import { PERMISSIONS_KEY } from '../../decorators/permissions.decorator';
import { OrdersSummaryService } from './orders-summary.service';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('../../templates/pdf-renderer.service', () => ({
  PdfRendererService: class PdfRendererService {},
}));

const orderId = 'order-id';
const caller = { userId: 'caller-user-id' } as never;

describe('OrdersController', () => {
  let controller: OrdersController;
  let ordersService: Record<keyof OrdersService, jest.Mock>;
  let ordersSummaryService: Record<keyof OrdersSummaryService, jest.Mock>;

  beforeEach(async () => {
    ordersService = {
      getOrders: jest.fn(),
      getOrderStats: jest.fn(),
      exportOrdersExcel: jest.fn(),
      exportOrderPdf: jest.fn(),
      exportOrdersSummaryPdf: jest.fn(),
      getOrder: jest.fn(),
      getOrderItems: jest.fn(),
      createOrder: jest.fn(),
      updateOrder: jest.fn(),
      updateOrderBuyerPo: jest.fn(),
      approveOrder: jest.fn(),
      rejectOrder: jest.fn(),
      deleteOrder: jest.fn(),
    };
    ordersSummaryService = {
      getOrderValueSummary: jest.fn(),
      getOrderTopValue: jest.fn(),
      getOverdueOrders: jest.fn(),
      getOrderProgress: jest.fn(),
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
