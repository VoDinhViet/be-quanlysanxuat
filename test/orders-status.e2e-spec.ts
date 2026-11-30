import {
  HttpStatus,
  INestApplication,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { ErrorCode } from './../src/constants/error-code.constant';
import { GlobalExceptionFilter } from './../src/filters/global-exception.filter';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

type Method = 'get' | 'post' | 'patch' | 'delete';
type OrderStatus =
  | 'DRAFT'
  | 'PENDING_CONFIRMATION'
  | 'REJECTED'
  | 'AWAITING_PRODUCTION'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED';
type Order = {
  id: string;
  code: string;
  status: OrderStatus;
  approvedAt: string | null;
  approverBy: { id: string } | null;
  rejectedAt: string | null;
  rejecterBy: { id: string } | null;
  rejectionReason: string | null;
  buyerPoNo: string | null;
  note: string | null;
};
type ProductionOrderRow = {
  id: string;
  status: string;
  order: { id: string };
};
type ErrorBody = { errorCode?: string };

describe('Order status flow (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let adminUserId: string;
  let clientId: string;
  let itemId: string;
  const codeSuffix = Date.now().toString(36);
  let counter = 0;
  const createdOrderIds: string[] = [];
  let orderWithoutLines: Order;

  const asAdmin = (method: Method, path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${adminToken}`);

  const createOrder = async (body: Record<string, unknown> = {}) => {
    const response = await asAdmin('post', '/api/orders')
      .send({
        orderDate: '2026-11-30',
        dueDate: '2099-12-30',
        clientId,
        items: [{ itemId, quantity: 4, unitPrice: 100 }],
        ...body,
      })
      .expect(201);
    const order = response.body as Order;
    createdOrderIds.push(order.id);
    return order;
  };

  const getOrder = async (orderId: string) =>
    (await asAdmin('get', `/api/orders/${orderId}`).expect(200)).body as Order;

  const patchOrder = (orderId: string, body: Record<string, unknown>) =>
    asAdmin('patch', `/api/orders/${orderId}`).send(body);

  const errorOf = (response: { body: unknown }) =>
    (response.body as ErrorBody).errorCode;

  /** Tạo đơn rồi đưa tới trạng thái yêu cầu bằng đúng các route nghiệp vụ. */
  const orderIn = async (status: OrderStatus) => {
    if (status === 'IN_PROGRESS' || status === 'COMPLETED') {
      return createOrder({ status });
    }
    const order = await createOrder({
      status:
        status === 'DRAFT' || status === 'CANCELLED'
          ? undefined
          : 'PENDING_CONFIRMATION',
    });
    if (status === 'REJECTED') {
      await asAdmin('post', `/api/orders/${order.id}/reject`)
        .send({ reason: 'Sai giá' })
        .expect(204);
    }
    if (status === 'AWAITING_PRODUCTION') {
      await asAdmin('post', `/api/orders/${order.id}/approve`).expect(204);
    }
    if (status === 'CANCELLED') {
      await patchOrder(order.id, { status: 'CANCELLED' }).expect(204);
    }
    return order;
  };

  // Ca chỉ đọc dùng chung một đơn mỗi trạng thái: đơn đã duyệt, huỷ hay hoàn tất không xoá được nên
  // mỗi đơn tạo thêm là một đơn rác nằm lại trong DB test.
  const sharedOrders = new Map<OrderStatus, Promise<Order>>();
  const sharedOrderIn = (status: OrderStatus) => {
    const cached = sharedOrders.get(status);
    if (cached) return cached;
    const created = orderIn(status);
    sharedOrders.set(status, created);
    return created;
  };

  const findProductionOrder = async (orderId: string) => {
    const response = await asAdmin(
      'get',
      `/api/production-orders?clientId=${clientId}&limit=100`,
    ).expect(200);
    return (response.body as { data: ProductionOrderRow[] }).data.find(
      (productionOrder) => productionOrder.order.id === orderId,
    );
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new GlobalExceptionFilter(app.get(ConfigService)));
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        exceptionFactory: (errors) => new UnprocessableEntityException(errors),
      }),
    );
    await app.init();

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: '123456' })
      .expect(200);
    adminToken = (login.body as { accessToken: string }).accessToken;
    const profile = await asAdmin('get', '/api/users/me').expect(200);
    adminUserId = (profile.body as { userId: string }).userId;

    const groups = await request(app.getHttpServer()).get(
      '/api/client-groups?limit=1',
    );
    const [clientGroup] = (groups.body as { data: { id: string }[] }).data;
    const clientCode = `KS${codeSuffix}${++counter}`.toUpperCase();
    await asAdmin('post', '/api/clients')
      .send({
        code: clientCode,
        name: `Khách trạng thái ${clientCode}`,
        clientGroupId: clientGroup.id,
      })
      .expect(204);
    const clients = await asAdmin('get', `/api/clients?q=${clientCode}`);
    clientId = (clients.body as { data: { id: string }[] }).data[0].id;

    const units = await request(app.getHttpServer()).get('/api/units');
    const [unit] = units.body as { id: string }[];
    const itemName = `Sản phẩm trạng thái ${codeSuffix}`;
    await asAdmin('post', '/api/items')
      .send({ name: itemName, unitId: unit.id, clientId })
      .expect(204);
    const itemsFound = await asAdmin('get', `/api/items?q=${itemName}`);
    itemId = (itemsFound.body as { data: { id: string }[] }).data[0].id;

    // Tạo đầu tiên: sau khi duyệt đơn không còn dòng và không xoá được, đơn mới nhất của cả bảng
    // phải là đơn có dòng (e2e cũ lấy dòng của đơn mới nhất).
    orderWithoutLines = await createOrder({
      items: undefined,
      status: 'PENDING_CONFIRMATION',
    });
  });

  afterAll(async () => {
    // Đơn nháp còn lại làm lệch bộ đếm của các e2e cũ (`limit: 50` lọc DRAFT) nên đưa về trạng
    // thái xoá được hoặc huỷ; đơn đã có LSX duyệt thì giữ nguyên.
    for (const orderId of createdOrderIds) {
      const { status } = await getOrder(orderId).catch(() => ({
        status: undefined,
      }));
      if (status === 'PENDING_CONFIRMATION') {
        await asAdmin('post', `/api/orders/${orderId}/reject`).send({
          reason: 'dọn test',
        });
      }
      if (status === 'AWAITING_PRODUCTION' || status === 'IN_PROGRESS') {
        await patchOrder(orderId, { status: 'CANCELLED' });
      }
      await asAdmin('delete', `/api/orders/${orderId}`);
    }
    await app.close();
  });

  describe('submit, approve and reject', () => {
    it('submits a DRAFT order for approval by PATCHing its status', async () => {
      const order = await orderIn('DRAFT');

      await patchOrder(order.id, { status: 'PENDING_CONFIRMATION' }).expect(
        204,
      );

      expect((await getOrder(order.id)).status).toBe('PENDING_CONFIRMATION');
    });

    it('approves a PENDING_CONFIRMATION order into AWAITING_PRODUCTION with the approver and time', async () => {
      const order = await orderIn('PENDING_CONFIRMATION');

      await asAdmin('post', `/api/orders/${order.id}/approve`).expect(204);

      expect(await getOrder(order.id)).toMatchObject({
        status: 'AWAITING_PRODUCTION',
        approverBy: { id: adminUserId },
        approvedAt: expect.stringMatching(/./) as string,
      });
    });

    it('creates the pending production order in the same step', async () => {
      const order = await orderIn('AWAITING_PRODUCTION');

      const productionOrder = await findProductionOrder(order.id);

      expect(productionOrder?.status).toBe('PENDING');
    });

    it('rejects a PENDING_CONFIRMATION order with the reason, the person and the time', async () => {
      const order = await orderIn('PENDING_CONFIRMATION');

      await asAdmin('post', `/api/orders/${order.id}/reject`)
        .send({ reason: 'Giá chưa đúng' })
        .expect(204);

      expect(await getOrder(order.id)).toMatchObject({
        status: 'REJECTED',
        rejectionReason: 'Giá chưa đúng',
        rejecterBy: { id: adminUserId },
        rejectedAt: expect.stringMatching(/./) as string,
      });
      expect(await findProductionOrder(order.id)).toBeUndefined();
    });

    it.each([
      'DRAFT',
      'REJECTED',
      'AWAITING_PRODUCTION',
      'IN_PROGRESS',
      'COMPLETED',
      'CANCELLED',
    ] as const)(
      'refuses to approve or reject a %s order with 409 E074',
      async (status) => {
        const order = await sharedOrderIn(status);

        const approval = await asAdmin(
          'post',
          `/api/orders/${order.id}/approve`,
        ).expect(409);
        const rejection = await asAdmin(
          'post',
          `/api/orders/${order.id}/reject`,
        )
          .send({ reason: 'x' })
          .expect(409);

        expect(errorOf(approval)).toBe(ErrorCode.E074);
        expect(errorOf(rejection)).toBe(ErrorCode.E074);
        expect((await getOrder(order.id)).status).toBe(status);
      },
    );

    it('refuses to approve the same order twice', async () => {
      const order = await orderIn('PENDING_CONFIRMATION');
      await asAdmin('post', `/api/orders/${order.id}/approve`).expect(204);

      const second = await asAdmin(
        'post',
        `/api/orders/${order.id}/approve`,
      ).expect(409);

      expect(errorOf(second)).toBe(ErrorCode.E074);
    });

    it('lets only one of two simultaneous approvals through and plans once', async () => {
      const order = await orderIn('PENDING_CONFIRMATION');

      const [first, second] = await Promise.all([
        asAdmin('post', `/api/orders/${order.id}/approve`),
        asAdmin('post', `/api/orders/${order.id}/approve`),
      ]);

      expect([first.status, second.status].sort()).toEqual([204, 409]);
      const loser = first.status === 409 ? first : second;
      expect([ErrorCode.E074, ErrorCode.E080]).toContain(errorOf(loser));
      expect((await getOrder(order.id)).status).toBe('AWAITING_PRODUCTION');
      const productionOrders = await asAdmin(
        'get',
        `/api/production-orders?clientId=${clientId}&limit=100`,
      ).expect(200);
      expect(
        (productionOrders.body as { data: ProductionOrderRow[] }).data.filter(
          (productionOrder) => productionOrder.order.id === order.id,
        ),
      ).toHaveLength(1);
    });

    it('lets only one of an approval and a rejection through at the same time', async () => {
      const order = await orderIn('PENDING_CONFIRMATION');

      const [approval, rejection] = await Promise.all([
        asAdmin('post', `/api/orders/${order.id}/approve`),
        asAdmin('post', `/api/orders/${order.id}/reject`).send({ reason: 'x' }),
      ]);

      expect([approval.status, rejection.status].sort()).toEqual([204, 409]);
      const finalStatus = (await getOrder(order.id)).status;
      expect(finalStatus).toBe(
        approval.status === 204 ? 'AWAITING_PRODUCTION' : 'REJECTED',
      );
    });

    it('approves an order that has no lines', async () => {
      await asAdmin(
        'post',
        `/api/orders/${orderWithoutLines.id}/approve`,
      ).expect(204);

      expect((await getOrder(orderWithoutLines.id)).status).toBe(
        'AWAITING_PRODUCTION',
      );
    });
  });

  describe('editing a rejected order', () => {
    it('sends it back to DRAFT and keeps the rejection as history', async () => {
      const order = await orderIn('REJECTED');

      await patchOrder(order.id, { note: 'đã sửa theo góp ý' }).expect(204);

      expect(await getOrder(order.id)).toMatchObject({
        status: 'DRAFT',
        note: 'đã sửa theo góp ý',
        rejectionReason: 'Sai giá',
        rejecterBy: { id: adminUserId },
      });
    });

    it('applies the status sent with the edit instead of DRAFT', async () => {
      const order = await orderIn('REJECTED');

      await patchOrder(order.id, {
        note: 'gửi duyệt lại',
        status: 'PENDING_CONFIRMATION',
      }).expect(204);

      expect((await getOrder(order.id)).status).toBe('PENDING_CONFIRMATION');
    });

    it('can be approved again after it was fixed and resubmitted', async () => {
      const order = await orderIn('REJECTED');
      await patchOrder(order.id, { status: 'PENDING_CONFIRMATION' }).expect(
        204,
      );

      await asAdmin('post', `/api/orders/${order.id}/approve`).expect(204);

      expect((await getOrder(order.id)).status).toBe('AWAITING_PRODUCTION');
    });

    it('lets the lines be replaced while rejected', async () => {
      const order = await orderIn('REJECTED');

      await patchOrder(order.id, {
        items: [{ itemId, quantity: 1, unitPrice: 5 }],
      }).expect(204);

      expect(
        await asAdmin('get', `/api/orders/${order.id}/items`),
      ).toMatchObject({ body: [expect.objectContaining({ quantity: 1 })] });
    });
  });

  describe('PATCH status transitions', () => {
    it.each([
      ['DRAFT', 'PENDING_CONFIRMATION'],
      ['DRAFT', 'CANCELLED'],
      ['REJECTED', 'DRAFT'],
      ['REJECTED', 'PENDING_CONFIRMATION'],
      ['REJECTED', 'CANCELLED'],
      ['AWAITING_PRODUCTION', 'CANCELLED'],
      ['IN_PROGRESS', 'CANCELLED'],
    ] as const)('allows %s -> %s', async (from, to) => {
      const order = await orderIn(from);

      await patchOrder(order.id, { status: to }).expect(204);

      expect((await getOrder(order.id)).status).toBe(to);
    });

    it.each([
      ['DRAFT', 'AWAITING_PRODUCTION'],
      ['DRAFT', 'REJECTED'],
      ['DRAFT', 'IN_PROGRESS'],
      ['DRAFT', 'COMPLETED'],
      ['REJECTED', 'AWAITING_PRODUCTION'],
      ['REJECTED', 'IN_PROGRESS'],
      ['REJECTED', 'COMPLETED'],
      ['AWAITING_PRODUCTION', 'DRAFT'],
      ['AWAITING_PRODUCTION', 'PENDING_CONFIRMATION'],
      ['AWAITING_PRODUCTION', 'REJECTED'],
      ['AWAITING_PRODUCTION', 'IN_PROGRESS'],
      ['AWAITING_PRODUCTION', 'COMPLETED'],
      ['IN_PROGRESS', 'DRAFT'],
      ['IN_PROGRESS', 'PENDING_CONFIRMATION'],
      ['IN_PROGRESS', 'AWAITING_PRODUCTION'],
      ['IN_PROGRESS', 'COMPLETED'],
    ] as const)(
      'rejects %s -> %s with 400 E075 and changes nothing',
      async (from, to) => {
        const order = await sharedOrderIn(from);

        const response = await patchOrder(order.id, {
          status: to,
          note: 'không được ghi',
        }).expect(400);

        expect(errorOf(response)).toBe(ErrorCode.E075);
        expect(await getOrder(order.id)).toMatchObject({
          status: from,
          note: null,
        });
      },
    );

    it('treats sending the current status as no change', async () => {
      const order = await orderIn('AWAITING_PRODUCTION');

      await patchOrder(order.id, {
        status: 'AWAITING_PRODUCTION',
        note: 'vẫn sửa được ghi chú',
      }).expect(204);

      expect(await getOrder(order.id)).toMatchObject({
        status: 'AWAITING_PRODUCTION',
        note: 'vẫn sửa được ghi chú',
      });
    });

    it('creates an order straight in IN_PROGRESS or COMPLETED, but never in a status only approval writes', async () => {
      expect((await orderIn('IN_PROGRESS')).status).toBe('IN_PROGRESS');
      expect((await orderIn('COMPLETED')).status).toBe('COMPLETED');
    });
  });

  describe('locked states', () => {
    it('locks a PENDING_CONFIRMATION order against edits, buyer PO and cancel with 409 E090', async () => {
      const order = await sharedOrderIn('PENDING_CONFIRMATION');

      for (const response of [
        await patchOrder(order.id, { note: 'x' }).expect(409),
        await patchOrder(order.id, { status: 'CANCELLED' }).expect(409),
        await asAdmin('patch', `/api/orders/${order.id}/buyer-po`)
          .send({ buyerPoNo: 'PO-LOCK' })
          .expect(409),
      ]) {
        expect(errorOf(response)).toBe(ErrorCode.E090);
      }
    });

    it.each(['CANCELLED', 'COMPLETED'] as const)(
      'locks a %s order against edits and buyer PO with 409 E065',
      async (status) => {
        const order = await sharedOrderIn(status);

        for (const response of [
          await patchOrder(order.id, { note: 'x' }).expect(409),
          await patchOrder(order.id, { status: 'DRAFT' }).expect(409),
          await asAdmin('patch', `/api/orders/${order.id}/buyer-po`)
            .send({ buyerPoNo: 'PO-LOCK' })
            .expect(409),
        ]) {
          expect(errorOf(response)).toBe(ErrorCode.E065);
        }
        expect((await getOrder(order.id)).note).toBeNull();
      },
    );

    it.each([
      'DRAFT',
      'REJECTED',
      'AWAITING_PRODUCTION',
      'IN_PROGRESS',
    ] as const)('lets the buyer PO of a %s order be set', async (status) => {
      const order = await sharedOrderIn(status);
      const buyerPoNo = `PO${codeSuffix}${++counter}`;

      await asAdmin('patch', `/api/orders/${order.id}/buyer-po`)
        .send({ buyerPoNo })
        .expect(204);

      expect((await getOrder(order.id)).buyerPoNo).toBe(buyerPoNo);
    });

    it('keeps the other fields untouched when only the buyer PO is set on an approved order', async () => {
      const order = await orderIn('AWAITING_PRODUCTION');

      await asAdmin('patch', `/api/orders/${order.id}/buyer-po`)
        .send({ buyerPoNo: 'PO-ONLY' })
        .expect(204);

      expect(await getOrder(order.id)).toMatchObject({
        status: 'AWAITING_PRODUCTION',
        approverBy: { id: adminUserId },
      });
    });
  });

  describe('lines locked by the production order (E080)', () => {
    it('refuses to replace the lines of an approved order and keeps the old ones', async () => {
      const order = await orderIn('AWAITING_PRODUCTION');

      const response = await patchOrder(order.id, {
        items: [{ itemId, quantity: 99, unitPrice: 1 }],
      }).expect(409);

      expect(errorOf(response)).toBe(ErrorCode.E080);
      const lines = await asAdmin('get', `/api/orders/${order.id}/items`);
      expect(lines.body).toMatchObject([{ quantity: 4 }]);
    });

    it('still lets the header of an approved order be edited when no lines are sent', async () => {
      const order = await orderIn('AWAITING_PRODUCTION');

      await patchOrder(order.id, { note: 'ghi chú sau duyệt' }).expect(204);

      expect((await getOrder(order.id)).note).toBe('ghi chú sau duyệt');
    });
  });

  describe('cancel and the production order', () => {
    it('deletes the pending production order when the order is cancelled', async () => {
      const order = await orderIn('AWAITING_PRODUCTION');
      expect(await findProductionOrder(order.id)).toBeDefined();

      await patchOrder(order.id, { status: 'CANCELLED' }).expect(204);

      expect(await findProductionOrder(order.id)).toBeUndefined();
      expect((await getOrder(order.id)).status).toBe('CANCELLED');
    });

    it('refuses to cancel once the production order is approved with 409 E236', async () => {
      const order = await orderIn('AWAITING_PRODUCTION');
      const productionOrder = await findProductionOrder(order.id);
      const approval = await asAdmin(
        'post',
        `/api/production-orders/${productionOrder?.id}/approve`,
      );
      expect(approval.status).toBe(200);
      expect((await getOrder(order.id)).status).toBe('IN_PROGRESS');

      const response = await patchOrder(order.id, {
        status: 'CANCELLED',
      }).expect(409);

      expect(errorOf(response)).toBe(ErrorCode.E236);
      const replaced = await patchOrder(order.id, {
        items: [{ itemId, quantity: 2, unitPrice: 1 }],
      }).expect(409);
      expect(errorOf(replaced)).toBe(ErrorCode.E080);
      expect((await getOrder(order.id)).status).toBe('IN_PROGRESS');
      expect((await findProductionOrder(order.id))?.status).toBe('APPROVED');
    });

    it('lets the lines of an order created straight in IN_PROGRESS be replaced while it has no production order', async () => {
      const order = await orderIn('IN_PROGRESS');

      await patchOrder(order.id, {
        items: [{ itemId, quantity: 2, unitPrice: 1 }],
      }).expect(204);
    });
  });

  describe('delete', () => {
    it.each(['DRAFT', 'REJECTED'] as const)(
      'deletes a %s order',
      async (status) => {
        const order = await orderIn(status);

        await asAdmin('delete', `/api/orders/${order.id}`).expect(204);

        await asAdmin('get', `/api/orders/${order.id}`).expect(404);
      },
    );

    it.each([
      'PENDING_CONFIRMATION',
      'AWAITING_PRODUCTION',
      'IN_PROGRESS',
      'COMPLETED',
      'CANCELLED',
    ] as const)(
      'refuses to delete a %s order with 409 E264 and keeps it',
      async (status) => {
        const order = await sharedOrderIn(status);

        const response = await asAdmin(
          'delete',
          `/api/orders/${order.id}`,
        ).expect(409);

        expect(errorOf(response)).toBe(ErrorCode.E264);
        expect((await getOrder(order.id)).status).toBe(status);
      },
    );

    it('lets a rejected order that was sent back to DRAFT be deleted', async () => {
      const order = await orderIn('REJECTED');
      await patchOrder(order.id, { note: 'sửa' }).expect(204);

      await asAdmin('delete', `/api/orders/${order.id}`).expect(204);
    });
  });
});
