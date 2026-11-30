import {
  HttpStatus,
  INestApplication,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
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
type Page<TRecord> = {
  data: TRecord[];
  pagination: {
    limit: number;
    currentPage: number;
    totalRecords: number;
    totalPages: number;
  };
};
type OrderSummary = {
  id: string;
  code: string;
  status: string;
  buyerPoNo: string | null;
  client: { id: string } | null;
  assignedUser: { id: string } | null;
  createdAt: string;
};
type OrderDetail = OrderSummary & {
  subtotal: number;
  total: number;
  files: unknown[];
  creatorBy: { id: string } | null;
};
type ErrorBody = { errorCode?: string };

describe('Orders (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  const codeSuffix = Date.now().toString(36);
  let counter = 0;
  const createdOrderIds: string[] = [];

  let clientId: string;
  let contactId: string;
  let otherClientId: string;
  let otherContactId: string;
  let itemId: string;
  let itemCode: string;
  let itemName: string;
  let adminUserId: string;
  let salesUserId: string;
  let departmentId: string;
  let positionId: string;
  const clientName = `Khách Thử ${codeSuffix}`;

  const authorized = (token: string, method: Method, path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
  const asAdmin = (method: Method, path: string) =>
    authorized(adminToken, method, path);

  const nextName = (prefix: string) => `${prefix}${codeSuffix}${++counter}`;
  const randomId = () => randomUUID();

  const login = (identifier: string) =>
    request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier, password: '123456' });

  const createRole = async (permissions: string[]) => {
    const code = nextName('OR').toUpperCase();
    await asAdmin('post', '/api/roles')
      .send({ code, name: code, permissions })
      .expect(204);
    const found = await asAdmin('get', `/api/roles?q=${code}`);
    return (found.body as { id: string }[])[0].id;
  };

  const createUserWithRole = async (permissions: string[]) => {
    const roleId = await createRole(permissions);
    const username = nextName('o').toLowerCase();
    const fullName = `Nhân viên ${username}`;
    await asAdmin('post', '/api/users')
      .send({
        fullName,
        gender: 'MALE',
        departmentId,
        positionId,
        hireDate: '2026-01-01',
        credential: {
          username,
          email: `${username}@example.com`,
          password: '123456',
          roleId,
        },
      })
      .expect(204);
    const loggedIn = await login(username).expect(200);
    const found = await asAdmin('get', `/api/users?q=${fullName}`);
    return {
      token: (loggedIn.body as { accessToken: string }).accessToken,
      userId: (found.body as Page<{ id: string }>).data[0].id,
    };
  };

  const createClient = async (name: string) => {
    const groups = await request(app.getHttpServer()).get(
      '/api/client-groups?limit=1',
    );
    const [clientGroup] = (groups.body as Page<{ id: string }>).data;
    const code = nextName('KH').toUpperCase();
    await asAdmin('post', '/api/clients')
      .send({
        code,
        name,
        clientGroupId: clientGroup.id,
        contacts: [{ name: `Liên hệ ${code}` }],
      })
      .expect(204);
    const clients = await asAdmin('get', `/api/clients?q=${code}`);
    const [client] = (clients.body as Page<{ id: string }>).data;
    const contacts = await asAdmin('get', `/api/clients/${client.id}/contacts`);
    return {
      clientId: client.id,
      contactId: (contacts.body as { id: string }[])[0].id,
    };
  };

  const createOrder = async (body: Record<string, unknown> = {}) => {
    const response = await asAdmin('post', '/api/orders')
      .send({
        orderDate: '2026-11-30',
        dueDate: '2026-12-30',
        clientId,
        items: [{ itemId, quantity: 1, unitPrice: 100 }],
        ...body,
      })
      .expect(201);
    const order = response.body as OrderDetail;
    createdOrderIds.push(order.id);
    return order;
  };

  const getOrder = async (orderId: string) =>
    (await asAdmin('get', `/api/orders/${orderId}`).expect(200))
      .body as OrderDetail;

  const listOrders = async (query: Record<string, string | number>) =>
    (await asAdmin('get', '/api/orders').query(query).expect(200))
      .body as Page<OrderSummary>;

  const errorOf = (response: { body: unknown }) =>
    (response.body as ErrorBody).errorCode;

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

    adminToken = (
      (await login('admin').expect(200)).body as { accessToken: string }
    ).accessToken;
    const profile = await asAdmin('get', '/api/users/me').expect(200);
    adminUserId = (profile.body as { userId: string }).userId;
    departmentId = (profile.body as { departmentId: string }).departmentId;
    const positions = await request(app.getHttpServer()).get(
      `/api/positions?departmentId=${departmentId}&limit=1`,
    );
    positionId = (positions.body as Page<{ id: string }>).data[0].id;

    ({ clientId, contactId } = await createClient(clientName));
    ({ clientId: otherClientId, contactId: otherContactId } =
      await createClient(`Khách Khác ${codeSuffix}`));

    const units = await request(app.getHttpServer()).get('/api/units');
    const [unit] = units.body as { id: string }[];
    itemName = `Sản phẩm đơn ${codeSuffix}`;
    await asAdmin('post', '/api/items')
      .send({ name: itemName, unitId: unit.id, clientId })
      .expect(204);
    const itemsFound = await asAdmin('get', `/api/items?q=${itemName}`);
    const [item] = (itemsFound.body as Page<{ id: string; code: string }>).data;
    itemId = item.id;
    itemCode = item.code;

    salesUserId = (await createUserWithRole(['orders:read'])).userId;
  });

  afterAll(async () => {
    // Đơn nháp còn lại làm lệch bộ đếm của các e2e cũ (`limit: 50` lọc DRAFT) nên xoá hết.
    for (const orderId of createdOrderIds) {
      const detail = await asAdmin('get', `/api/orders/${orderId}`);
      const { status } = detail.body as { status?: string };
      if (status === 'PENDING_CONFIRMATION') {
        await asAdmin('post', `/api/orders/${orderId}/reject`).send({
          reason: 'dọn test',
        });
      }
      await asAdmin('delete', `/api/orders/${orderId}`);
    }
    await app.close();
  });

  describe('access control', () => {
    const routes = (orderId: string) =>
      [
        ['get', '/api/orders'],
        ['get', '/api/orders/stats'],
        ['get', '/api/orders/value-summary'],
        ['get', '/api/orders/top-value'],
        ['get', '/api/orders/overdue'],
        ['get', '/api/orders/progress'],
        ['get', '/api/orders/export-excel'],
        ['get', '/api/orders/export'],
        ['get', '/api/orders/export-summary-pdf'],
        ['get', `/api/orders/${orderId}`],
        ['get', `/api/orders/${orderId}/export-pdf`],
        ['get', `/api/orders/${orderId}/items`],
        ['post', '/api/orders'],
        ['patch', `/api/orders/${orderId}`],
        ['patch', `/api/orders/${orderId}/buyer-po`],
        ['post', `/api/orders/${orderId}/approve`],
        ['post', `/api/orders/${orderId}/reject`],
        ['delete', `/api/orders/${orderId}`],
      ] as const;

    it('rejects every route without a token with 401', async () => {
      for (const [method, path] of routes(randomId())) {
        await request(app.getHttpServer())[method](path).expect(401);
      }
    });

    it('rejects every route with a malformed token with 401', async () => {
      for (const [method, path] of routes(randomId())) {
        await request(app.getHttpServer())
          [method](path)
          .set('Authorization', 'Bearer not-a-jwt')
          .expect(401);
      }
    });

    it('rejects every route for a user with unrelated permissions with 403', async () => {
      const { token } = await createUserWithRole(['departments:read']);

      for (const [method, path] of routes(randomId())) {
        await authorized(token, method, path).send({}).expect(403);
      }
    });

    it('lets orders:read read but not write', async () => {
      const { token } = await createUserWithRole(['orders:read']);
      const order = await createOrder();

      await authorized(token, 'get', '/api/orders').expect(200);
      await authorized(token, 'get', `/api/orders/${order.id}`).expect(200);
      await authorized(token, 'get', `/api/orders/${order.id}/items`).expect(
        200,
      );
      await authorized(token, 'get', '/api/orders/stats').expect(200);
      await authorized(token, 'post', '/api/orders').send({}).expect(403);
      await authorized(token, 'patch', `/api/orders/${order.id}`)
        .send({})
        .expect(403);
      await authorized(token, 'delete', `/api/orders/${order.id}`).expect(403);
    });

    it('lets orders:create create but not read', async () => {
      const { token } = await createUserWithRole(['orders:create']);

      await authorized(token, 'post', '/api/orders')
        .send({ orderDate: '2026-11-30', dueDate: '2026-12-30', clientId })
        .expect(201)
        .expect((response) => {
          createdOrderIds.push((response.body as { id: string }).id);
        });
      await authorized(token, 'get', '/api/orders').expect(403);
    });

    it('lets orders:update edit and set the buyer PO but not delete or approve', async () => {
      const { token } = await createUserWithRole(['orders:update']);
      const order = await createOrder();

      await authorized(token, 'patch', `/api/orders/${order.id}`)
        .send({ note: 'sửa' })
        .expect(204);
      await authorized(token, 'patch', `/api/orders/${order.id}/buyer-po`)
        .send({ buyerPoNo: nextName('PO') })
        .expect(204);
      await authorized(token, 'delete', `/api/orders/${order.id}`).expect(403);
      await authorized(token, 'post', `/api/orders/${order.id}/approve`).expect(
        403,
      );
    });

    it('lets orders:approve approve and reject but not edit', async () => {
      const { token } = await createUserWithRole(['orders:approve']);
      const order = await createOrder({ status: 'PENDING_CONFIRMATION' });

      await authorized(token, 'post', `/api/orders/${order.id}/reject`)
        .send({ reason: 'thử' })
        .expect(204);
      await authorized(token, 'patch', `/api/orders/${order.id}`)
        .send({ note: 'x' })
        .expect(403);
    });

    it('lets orders:delete delete but not edit', async () => {
      const { token } = await createUserWithRole(['orders:delete']);
      const order = await createOrder();

      await authorized(token, 'patch', `/api/orders/${order.id}`)
        .send({ note: 'x' })
        .expect(403);
      await authorized(token, 'delete', `/api/orders/${order.id}`).expect(204);
    });
  });

  describe('request validation (422)', () => {
    const validBody = () => ({
      orderDate: '2026-11-30',
      dueDate: '2026-12-30',
      clientId,
    });

    it.each([
      ['a missing orderDate', { orderDate: undefined }],
      ['a missing dueDate', { dueDate: undefined }],
      ['a malformed clientId', { clientId: 'not-a-uuid' }],
      ['an unknown currency', { currency: 'XYZ' }],
      ['a zero exchangeRate', { exchangeRate: 0 }],
      ['a negative discountValue', { discountValue: -1 }],
      ['a VAT above 100', { vatPercent: 101 }],
      ['a negative shippingFee', { shippingFee: -5 }],
      ['an unknown status', { status: 'DONE' }],
      ['a note over 1000 characters', { note: 'x'.repeat(1001) }],
      ['a buyerPoNo over 100 characters', { buyerPoNo: 'x'.repeat(101) }],
      ['a malformed file id', { fileIds: ['not-a-uuid'] }],
      ['a zero quantity', { items: [{ itemId: randomId(), quantity: 0 }] }],
      [
        'a negative unit price',
        { items: [{ itemId: randomId(), quantity: 1, unitPrice: -1 }] },
      ],
      [
        'a line discount above 100',
        {
          items: [
            {
              itemId: randomId(),
              quantity: 1,
              unitPrice: 1,
              discountPercent: 101,
            },
          ],
        },
      ],
      ['a line without an item', { items: [{ quantity: 1 }] }],
      [
        'a fractional sortOrder',
        { items: [{ itemId: randomId(), quantity: 1, sortOrder: 1.5 }] },
      ],
    ])('rejects POST /orders with %s', async (_label, patch) => {
      const response = await asAdmin('post', '/api/orders')
        .send({ ...validBody(), ...patch })
        .expect(422);

      expect(response.body).toMatchObject({ message: 'Validation failed' });
    });

    it('lists the invalid property in the error details', async () => {
      const response = await asAdmin('post', '/api/orders')
        .send({ ...validBody(), vatPercent: 101 })
        .expect(422);

      expect(
        (response.body as { details: { property: string }[] }).details,
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ property: 'vatPercent' }),
        ]),
      );
    });

    it('ignores properties the DTO does not declare', async () => {
      const order = await createOrder({ code: 'HACKED', subtotal: 999999 });

      expect(order.code).not.toBe('HACKED');
      expect(order.subtotal).toBe(100);
    });

    it.each([
      ['an unknown status', { status: 'DONE' }],
      ['a VAT above 100', { vatPercent: 101 }],
      ['a malformed client id', { clientId: 'x' }],
      ['an items entry without quantity', { items: [{ itemId: randomId() }] }],
    ])('rejects PATCH /orders/:orderId with %s', async (_label, patch) => {
      const order = await createOrder();

      await asAdmin('patch', `/api/orders/${order.id}`).send(patch).expect(422);
    });

    it.each([
      ['a missing buyerPoNo', {}],
      ['a buyerPoNo over 100 characters', { buyerPoNo: 'x'.repeat(101) }],
    ])('rejects PATCH buyer-po with %s', async (_label, body) => {
      const order = await createOrder();

      await asAdmin('patch', `/api/orders/${order.id}/buyer-po`)
        .send(body)
        .expect(422);
    });

    it.each([
      ['a missing reason', {}],
      ['a reason over 1000 characters', { reason: 'x'.repeat(1001) }],
    ])('rejects POST reject with %s', async (_label, body) => {
      const order = await createOrder({ status: 'PENDING_CONFIRMATION' });

      await asAdmin('post', `/api/orders/${order.id}/reject`)
        .send(body)
        .expect(422);
    });

    it.each([
      ['a zero limit', { limit: 0 }],
      ['a zero page', { page: 0 }],
      ['an unknown status', { status: 'DONE' }],
      ['a malformed clientId', { clientId: 'x' }],
      ['an order direction that does not exist', { order: 'SIDEWAYS' }],
    ])('rejects GET /orders with %s', async (_label, query) => {
      await asAdmin('get', '/api/orders').query(query).expect(422);
    });

    it.each([
      'GET /api/orders/not-a-uuid',
      'GET /api/orders/not-a-uuid/items',
      'GET /api/orders/not-a-uuid/export-pdf',
      'PATCH /api/orders/not-a-uuid',
      'POST /api/orders/not-a-uuid/approve',
      'DELETE /api/orders/not-a-uuid',
    ])('rejects a malformed order id on %s', async (route) => {
      const [method, path] = route.split(' ');

      const response = await asAdmin(method.toLowerCase() as Method, path).send(
        {},
      );

      expect([400, 422]).toContain(response.status);
    });
  });

  describe('create', () => {
    it('returns 201 with the stored order, a DRAFT status and the caller as creator and salesperson', async () => {
      const order = await createOrder({
        buyerPoNo: nextName('PO'),
        note: 'ghi chú',
      });

      expect(order).toMatchObject({
        status: 'DRAFT',
        client: { id: clientId },
        creatorBy: { id: adminUserId },
        assignedUser: { id: adminUserId },
        files: [],
      });
      expect(order.subtotal).toBe(100);
      expect(order.total).toBe(100);
    });

    it('stores what the response shows (read back)', async () => {
      const buyerPoNo = nextName('PO');
      const order = await createOrder({
        buyerPoNo,
        clientContactId: contactId,
        assignedUserId: salesUserId,
      });

      const stored = await getOrder(order.id);

      expect(stored).toMatchObject({
        id: order.id,
        code: order.code,
        buyerPoNo,
        assignedUser: { id: salesUserId },
      });
    });

    it.todo(
      'GET /api/orders/:orderId kỳ vọng clientContact (OrderResDto khai báo) là người liên hệ đã chọn, thực tế luôn undefined vì getOrder không join client_contacts',
    );

    it('creates an order without client, lines or contact', async () => {
      const order = await createOrder({
        clientId: undefined,
        items: undefined,
      });

      expect(order.client).toBeNull();
      expect(order.total).toBe(0);
      await asAdmin('get', `/api/orders/${order.id}/items`)
        .expect(200)
        .expect([]);
    });

    it('generates codes SOnnnn that increase with each new order', async () => {
      const first = await createOrder();
      const second = await createOrder();

      expect(first.code).toMatch(/^SO\d{4,}$/);
      expect(second.code).toMatch(/^SO\d{4,}$/);
      expect(Number(second.code.slice(2))).toBeGreaterThan(
        Number(first.code.slice(2)),
      );
    });

    it('gives parallel creations distinct codes', async () => {
      const orders = await Promise.all(
        Array.from({ length: 4 }, () => createOrder()),
      );

      expect(new Set(orders.map((order) => order.code)).size).toBe(4);
    });

    it('rejects a missing client with 404 E059 and creates nothing', async () => {
      const buyerPoNo = nextName('PO');

      const response = await asAdmin('post', '/api/orders')
        .send({
          orderDate: '2026-11-30',
          dueDate: '2026-12-30',
          clientId: randomId(),
          buyerPoNo,
        })
        .expect(404);

      expect(errorOf(response)).toBe(ErrorCode.E059);
      expect((await listOrders({ q: buyerPoNo })).pagination.totalRecords).toBe(
        0,
      );
    });

    it('rejects a missing salesperson with 404 E060', async () => {
      const response = await asAdmin('post', '/api/orders')
        .send({
          orderDate: '2026-11-30',
          dueDate: '2026-12-30',
          assignedUserId: randomId(),
        })
        .expect(404);

      expect(errorOf(response)).toBe(ErrorCode.E060);
    });

    it('rejects a missing item with 404 E061 and creates nothing', async () => {
      const buyerPoNo = nextName('PO');

      const response = await asAdmin('post', '/api/orders')
        .send({
          orderDate: '2026-11-30',
          dueDate: '2026-12-30',
          buyerPoNo,
          items: [{ itemId: randomId(), quantity: 1 }],
        })
        .expect(404);

      expect(errorOf(response)).toBe(ErrorCode.E061);
      expect((await listOrders({ q: buyerPoNo })).pagination.totalRecords).toBe(
        0,
      );
    });

    it('rejects a contact of another client with 422 E275', async () => {
      const response = await asAdmin('post', '/api/orders')
        .send({
          orderDate: '2026-11-30',
          dueDate: '2026-12-30',
          clientId,
          clientContactId: otherContactId,
        })
        .expect(422);

      expect(errorOf(response)).toBe(ErrorCode.E275);
    });

    it('rejects a contact on an order without a client with 422 E275', async () => {
      const response = await asAdmin('post', '/api/orders')
        .send({
          orderDate: '2026-11-30',
          dueDate: '2026-12-30',
          clientContactId: contactId,
        })
        .expect(422);

      expect(errorOf(response)).toBe(ErrorCode.E275);
    });

    it.each(['AWAITING_PRODUCTION', 'REJECTED'])(
      'rejects creating an order straight in %s with 400 E075',
      async (status) => {
        const response = await asAdmin('post', '/api/orders')
          .send({
            orderDate: '2026-11-30',
            dueDate: '2026-12-30',
            status,
          })
          .expect(400);

        expect(errorOf(response)).toBe(ErrorCode.E075);
      },
    );

    it('lets a new order start as PENDING_CONFIRMATION', async () => {
      const order = await createOrder({ status: 'PENDING_CONFIRMATION' });

      expect(order.status).toBe('PENDING_CONFIRMATION');
    });
  });

  describe('detail, items and update', () => {
    it('returns 404 E057 for an unknown order on every read, write and action route', async () => {
      const unknownId = randomId();

      for (const [method, path] of [
        ['get', `/api/orders/${unknownId}`],
        ['get', `/api/orders/${unknownId}/items`],
        ['get', `/api/orders/${unknownId}/export-pdf`],
        ['patch', `/api/orders/${unknownId}`],
        ['patch', `/api/orders/${unknownId}/buyer-po`],
        ['post', `/api/orders/${unknownId}/approve`],
        ['post', `/api/orders/${unknownId}/reject`],
        ['delete', `/api/orders/${unknownId}`],
      ] as const) {
        const response = await asAdmin(method, path).send(
          path.endsWith('buyer-po')
            ? { buyerPoNo: 'PO' }
            : path.endsWith('reject')
              ? { reason: 'x' }
              : {},
        );

        expect([path, response.status, errorOf(response)]).toEqual([
          path,
          404,
          ErrorCode.E057,
        ]);
      }
    });

    it('lists the lines of an order in sortOrder with item, unit and delivery quantities', async () => {
      const order = await createOrder({
        items: [
          { itemId, quantity: 5, unitPrice: 10, sortOrder: 2, note: 'sau' },
          { itemId, quantity: 3, unitPrice: 20, sortOrder: 1, note: 'trước' },
        ],
      });

      const response = await asAdmin(
        'get',
        `/api/orders/${order.id}/items`,
      ).expect(200);

      const lines = response.body as {
        note: string;
        quantity: number;
        issuedQty: number;
        remainingQty: number;
        productionQuantity: number | null;
        item: { id: string };
        unit: { id: string };
      }[];
      expect(lines.map((line) => line.note)).toEqual(['trước', 'sau']);
      expect(lines[0]).toMatchObject({
        quantity: 3,
        issuedQty: 0,
        remainingQty: 3,
        productionQuantity: null,
        item: { id: itemId },
      });
      expect(lines[0].unit.id).toEqual(expect.any(String));
    });

    it('updates the header fields and keeps the lines when no items are sent', async () => {
      const order = await createOrder();
      const buyerPoNo = nextName('PO');

      await asAdmin('patch', `/api/orders/${order.id}`)
        .send({
          buyerPoNo,
          note: 'đã sửa',
          assignedUserId: salesUserId,
          clientContactId: contactId,
        })
        .expect(204);

      const stored = await getOrder(order.id);
      expect(stored).toMatchObject({
        buyerPoNo,
        assignedUser: { id: salesUserId },
        subtotal: 100,
      });
    });

    it('replaces all lines when items are sent and recalculates the totals', async () => {
      const order = await createOrder();

      await asAdmin('patch', `/api/orders/${order.id}`)
        .send({
          items: [
            { itemId, quantity: 2, unitPrice: 50 },
            { itemId, quantity: 1, unitPrice: 25 },
          ],
        })
        .expect(204);

      const lines = (
        await asAdmin('get', `/api/orders/${order.id}/items`).expect(200)
      ).body as unknown[];
      expect(lines).toHaveLength(2);
      expect((await getOrder(order.id)).subtotal).toBe(125);
    });

    it('moves the order to another client, with a contact of that client', async () => {
      const order = await createOrder({ clientContactId: contactId });

      await asAdmin('patch', `/api/orders/${order.id}`)
        .send({ clientId: otherClientId, clientContactId: otherContactId })
        .expect(204);

      expect((await getOrder(order.id)).client).toMatchObject({
        id: otherClientId,
      });
    });

    it('moves the order to another client without a new contact', async () => {
      const order = await createOrder({ clientContactId: contactId });

      await asAdmin('patch', `/api/orders/${order.id}`)
        .send({ clientId: otherClientId })
        .expect(204);

      expect((await getOrder(order.id)).client).toMatchObject({
        id: otherClientId,
      });
    });

    it('rejects a contact that is not the order client contact with 422 E275', async () => {
      const order = await createOrder();

      const response = await asAdmin('patch', `/api/orders/${order.id}`)
        .send({ clientContactId: otherContactId })
        .expect(422);

      expect(errorOf(response)).toBe(ErrorCode.E275);
    });

    it('rejects a missing client, salesperson or item on update without changing the order', async () => {
      const order = await createOrder();

      expect(
        errorOf(
          await asAdmin('patch', `/api/orders/${order.id}`)
            .send({ clientId: randomId() })
            .expect(404),
        ),
      ).toBe(ErrorCode.E059);
      expect(
        errorOf(
          await asAdmin('patch', `/api/orders/${order.id}`)
            .send({ assignedUserId: randomId() })
            .expect(404),
        ),
      ).toBe(ErrorCode.E060);
      expect(
        errorOf(
          await asAdmin('patch', `/api/orders/${order.id}`)
            .send({ items: [{ itemId: randomId(), quantity: 1 }] })
            .expect(404),
        ),
      ).toBe(ErrorCode.E061);
      expect(await getOrder(order.id)).toMatchObject({
        client: { id: clientId },
        subtotal: 100,
      });
    });

    it('sets the buyer PO and trims it', async () => {
      const order = await createOrder();
      const buyerPoNo = nextName('PO');

      await asAdmin('patch', `/api/orders/${order.id}/buyer-po`)
        .send({ buyerPoNo: `  ${buyerPoNo}  ` })
        .expect(204);

      expect((await getOrder(order.id)).buyerPoNo).toBe(buyerPoNo);
    });
  });

  describe('delete', () => {
    it('soft deletes a DRAFT order so it disappears from the list and detail', async () => {
      const order = await createOrder({ buyerPoNo: nextName('PO') });

      await asAdmin('delete', `/api/orders/${order.id}`).expect(204);

      expect(
        errorOf(await asAdmin('get', `/api/orders/${order.id}`).expect(404)),
      ).toBe(ErrorCode.E057);
      expect(
        (await listOrders({ q: order.code })).pagination.totalRecords,
      ).toBe(0);
    });

    it('returns 404 E057 when the order is already deleted', async () => {
      const order = await createOrder();
      await asAdmin('delete', `/api/orders/${order.id}`).expect(204);

      const response = await asAdmin(
        'delete',
        `/api/orders/${order.id}`,
      ).expect(404);

      expect(errorOf(response)).toBe(ErrorCode.E057);
    });

    it('does not let a deleted order be edited, approved or read', async () => {
      const order = await createOrder();
      await asAdmin('delete', `/api/orders/${order.id}`).expect(204);

      await asAdmin('patch', `/api/orders/${order.id}`)
        .send({ note: 'x' })
        .expect(404);
      await asAdmin('post', `/api/orders/${order.id}/approve`).expect(404);
      await asAdmin('get', `/api/orders/${order.id}/items`).expect(404);
    });
  });

  describe('list', () => {
    let listClientId: string;
    let listClientCode: string;
    let clientOrders: OrderDetail[];
    const listBuyerPo = nextName('POLIST');

    beforeAll(async () => {
      const listClientName = `Công ty Đặc Biệt ${codeSuffix}`;
      ({ clientId: listClientId } = await createClient(listClientName));
      const clients = await asAdmin(
        'get',
        `/api/clients/${listClientId}`,
      ).expect(200);
      listClientCode = (clients.body as { code: string }).code;
      clientOrders = [];
      for (const [index, dueDate] of [
        '2026-12-01',
        '2026-12-15',
        '2026-12-31',
      ].entries()) {
        clientOrders.push(
          await createOrder({
            clientId: listClientId,
            dueDate,
            buyerPoNo: index === 0 ? listBuyerPo : undefined,
            assignedUserId: index === 2 ? salesUserId : undefined,
            status: index === 1 ? 'PENDING_CONFIRMATION' : undefined,
          }),
        );
      }
    });

    it('filters by client and returns the pagination block', async () => {
      const page = await listOrders({ clientId: listClientId, limit: 10 });

      expect(page.data.map((order) => order.id).sort()).toEqual(
        clientOrders.map((order) => order.id).sort(),
      );
      expect(page.pagination).toMatchObject({
        limit: 10,
        currentPage: 1,
        totalRecords: 3,
        totalPages: 1,
      });
    });

    it('pages through the matches without repeating or dropping any', async () => {
      const firstPage = await listOrders({
        clientId: listClientId,
        limit: 2,
        page: 1,
      });
      const secondPage = await listOrders({
        clientId: listClientId,
        limit: 2,
        page: 2,
      });
      const beyondPage = await listOrders({
        clientId: listClientId,
        limit: 2,
        page: 3,
      });

      expect(firstPage.pagination).toMatchObject({
        totalRecords: 3,
        totalPages: 2,
      });
      expect(firstPage.data).toHaveLength(2);
      expect(secondPage.data).toHaveLength(1);
      expect(beyondPage.data).toHaveLength(0);
      expect(
        [...firstPage.data, ...secondPage.data].map((order) => order.id).sort(),
      ).toEqual(clientOrders.map((order) => order.id).sort());
    });

    it('lists the newest order first whatever the order parameter says', async () => {
      const newestFirst = (
        await listOrders({ clientId: listClientId, order: 'ASC' })
      ).data;
      const sameWithDesc = (
        await listOrders({ clientId: listClientId, order: 'DESC' })
      ).data;

      expect(newestFirst.map((order) => order.id)).toEqual(
        [...clientOrders].reverse().map((order) => order.id),
      );
      expect(sameWithDesc.map((order) => order.id)).toEqual(
        newestFirst.map((order) => order.id),
      );
    });

    it('filters by status', async () => {
      const page = await listOrders({
        clientId: listClientId,
        status: 'PENDING_CONFIRMATION',
      });

      expect(page.data.map((order) => order.id)).toEqual([clientOrders[1].id]);
    });

    it('filters by salesperson', async () => {
      const page = await listOrders({
        clientId: listClientId,
        assignedUserId: salesUserId,
      });

      expect(page.data.map((order) => order.id)).toEqual([clientOrders[2].id]);
    });

    it('filters by due date with inclusive bounds', async () => {
      const inclusive = await listOrders({
        clientId: listClientId,
        startDate: '2026-12-15',
        endDate: '2026-12-15',
      });
      const fromStart = await listOrders({
        clientId: listClientId,
        startDate: '2026-12-02',
      });
      const untilEnd = await listOrders({
        clientId: listClientId,
        endDate: '2026-12-14',
      });

      expect(inclusive.data.map((order) => order.id)).toEqual([
        clientOrders[1].id,
      ]);
      expect(fromStart.pagination.totalRecords).toBe(2);
      expect(untilEnd.data.map((order) => order.id)).toEqual([
        clientOrders[0].id,
      ]);
    });

    it('combines filters with AND', async () => {
      const page = await listOrders({
        clientId: listClientId,
        status: 'DRAFT',
        assignedUserId: salesUserId,
        startDate: '2026-12-20',
      });

      expect(page.data.map((order) => order.id)).toEqual([clientOrders[2].id]);
      expect(
        (
          await listOrders({
            clientId: listClientId,
            status: 'PENDING_CONFIRMATION',
            assignedUserId: salesUserId,
          })
        ).pagination.totalRecords,
      ).toBe(0);
    });

    it('searches q by order code, case-insensitively', async () => {
      const page = await listOrders({ q: clientOrders[0].code.toLowerCase() });

      expect(page.data.map((order) => order.id)).toContain(clientOrders[0].id);
    });

    it('searches q by buyer PO number', async () => {
      const page = await listOrders({ q: listBuyerPo.toLowerCase() });

      expect(page.data.map((order) => order.id)).toEqual([clientOrders[0].id]);
    });

    it('searches q by client code and by client name without accents', async () => {
      const byCode = await listOrders({ q: listClientCode, limit: 10 });
      const byName = await listOrders({
        q: `cong ty dac biet ${codeSuffix}`,
        limit: 10,
      });

      expect(byCode.pagination.totalRecords).toBe(3);
      expect(byName.pagination.totalRecords).toBe(3);
    });

    it('searches q by the name and the code of a product on a line', async () => {
      const byName = await listOrders({
        q: `san pham don ${codeSuffix}`,
        clientId: listClientId,
      });
      const byCode = await listOrders({ q: itemCode, clientId: listClientId });

      expect(byName.pagination.totalRecords).toBe(3);
      expect(byCode.pagination.totalRecords).toBe(3);
    });

    it('counts an order once even when several lines match q', async () => {
      const { clientId: ownClientId } = await createClient(
        `Khách Trùng Dòng ${codeSuffix}`,
      );
      const order = await createOrder({
        clientId: ownClientId,
        buyerPoNo: nextName('PODUP'),
        items: [
          { itemId, quantity: 1 },
          { itemId, quantity: 2 },
        ],
      });

      const page = await listOrders({ q: itemCode, clientId: ownClientId });

      expect(page.pagination.totalRecords).toBe(1);
      expect(
        page.data.filter((listedOrder) => listedOrder.id === order.id),
      ).toHaveLength(1);
    });

    it('returns an empty page for a q that matches nothing', async () => {
      const page = await listOrders({ q: `khong-co-${codeSuffix}` });

      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBe(0);
    });

    it('excludes soft deleted orders from the list and its total', async () => {
      const doomed = await createOrder({ clientId: listClientId });
      const before = await listOrders({ clientId: listClientId });
      await asAdmin('delete', `/api/orders/${doomed.id}`).expect(204);

      const after = await listOrders({ clientId: listClientId });

      expect(after.pagination.totalRecords).toBe(
        before.pagination.totalRecords - 1,
      );
    });

    it('returns the client and users joined on each row', async () => {
      const [firstRow] = (
        await listOrders({
          clientId: listClientId,
          assignedUserId: salesUserId,
        })
      ).data;

      expect(firstRow).toMatchObject({
        client: { id: listClientId },
        assignedUser: { id: salesUserId },
      });
    });
  });
});
