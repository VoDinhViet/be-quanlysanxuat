import {
  HttpStatus,
  INestApplication,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { Workbook } from 'exceljs';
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
type ErrorBody = { errorCode?: string; message?: string };
type OutboundOrder = {
  id: string;
  code: string;
  status: string;
  fulfillmentDate: string;
  fulfillmentType: string;
  client: { id: string };
  orderCodes: string[];
  buyerPoNos: string[];
  totalQuantity: number;
  invoiceStatus: string;
  invoiceNo: string | null;
  invoiceDate: string | null;
  rejectionReason: string | null;
  note: string | null;
  sentAt: string | null;
  approvedAt: string | null;
  inventoryIssue: { id: string; code: string; status: string } | null;
  createdAt: string;
};
type OutboundLine = {
  id: string;
  orderItemId: string;
  quantity: number;
  orderedQuantity: number;
  issuedQuantity: number;
  onHandQuantity: number;
  heldQuantity: number;
  availableQuantity: number;
  productionJob: { id: string } | null;
  item: { id: string };
  note: string | null;
};
type Product = {
  itemId: string;
  itemCode: string;
  itemName: string;
  orderId: string;
  orderCode: string;
  orderItemId: string;
  buyerPoNo: string;
  jobId: string | null;
};
type LineInput = { product: Product; quantity: number; jobId?: string | null };

const DAY_MS = 24 * 60 * 60 * 1000;
// Ngày tính theo giờ Việt Nam như `vnToday()` ở BE; `offsetDays` âm là đã quá hạn.
const vnDate = (offsetDays = 0) =>
  new Date(Date.now() + 7 * 60 * 60 * 1000 + offsetDays * DAY_MS)
    .toISOString()
    .slice(0, 10);

describe('Outbound orders (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let unitId: string;
  let clientGroupId: string;
  const codeSuffix = Date.now().toString(36).toUpperCase();
  let counter = 0;
  const nextName = (prefix: string) =>
    `${prefix}${codeSuffix}${String(++counter).padStart(2, '0')}`;

  const authorized = (token: string, method: Method, path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
  const admin = (method: Method, path: string) =>
    authorized(adminToken, method, path);

  const login = (identifier: string) =>
    request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier, password: '123456' });

  const errorCodeOf = (response: { body: unknown }) =>
    (response.body as ErrorBody).errorCode;

  // Role và user chỉ có đúng các quyền cần kiểm, tạo inline như `users.e2e-spec.ts`.
  const createTokenWithPermissions = async (permissions: string[]) => {
    const roleCode = nextName('OR');
    await admin('post', '/api/roles')
      .send({ code: roleCode, name: roleCode, permissions })
      .expect(204);
    const roles = await admin('get', `/api/roles?q=${roleCode}`).expect(200);
    const [role] = roles.body as { id: string }[];
    const profile = await admin('get', '/api/users/me').expect(200);
    const { departmentId } = profile.body as { departmentId: string };
    const positions = await admin(
      'get',
      `/api/positions?departmentId=${departmentId}&limit=1`,
    ).expect(200);
    const [position] = (positions.body as { data: { id: string }[] }).data;
    const username = roleCode.toLowerCase();
    await admin('post', '/api/users')
      .send({
        fullName: `Outbound ${username}`,
        gender: 'OTHER',
        departmentId,
        positionId: position.id,
        hireDate: '2026-01-01',
        credential: {
          username,
          email: `${username}@example.com`,
          password: '123456',
          roleId: role.id,
        },
      })
      .expect(204);
    const loginResponse = await login(username).expect(200);
    return (loginResponse.body as { accessToken: string }).accessToken;
  };

  const createClient = async (label: string) => {
    const code = nextName(label);
    await admin('post', '/api/clients')
      .send({ code, name: `Khách ${code}`, clientGroupId })
      .expect(204);
    const clients = await admin('get', `/api/clients?q=${code}`).expect(200);
    return (clients.body as Page<{ id: string }>).data[0].id;
  };

  const adjustStock = async (
    itemId: string,
    adjustmentType: 'INCREASE' | 'DECREASE',
    quantity: number,
  ) => {
    const adjustmentDate = vnDate();
    await admin('post', '/api/inventory-adjustments')
      .send({
        adjustmentType,
        reason: 'STOCKTAKE',
        adjustmentDate,
        items: [{ itemId, quantity }],
      })
      .expect(204);
    const adjustments = await admin(
      'get',
      '/api/inventory-adjustments?limit=100&status=DRAFT',
    ).expect(200);
    const adjustment = (
      adjustments.body as Page<{
        id: string;
        items: { item: { id: string } }[];
      }>
    ).data.find((candidate) =>
      candidate.items.some((line) => line.item.id === itemId),
    );
    await admin(
      'post',
      `/api/inventory-adjustments/${adjustment?.id}/post`,
    ).expect(204);
  };

  // Mỗi sản phẩm là một mặt hàng FG riêng nên tồn và số đang giữ không lẫn với test khác. Đơn bán
  // đi đủ luồng duyệt (đơn -> LSX) để dòng đơn hiện ở popup "Chọn PO/Job cần giao" và có Job.
  const createProduct = async (
    clientId: string,
    options: {
      orderQuantity: number;
      stockQuantity: number;
      approveProduction?: boolean;
    },
  ): Promise<Product> => {
    const itemName = nextName('Sản phẩm DO ');
    await admin('post', '/api/items')
      .send({ name: itemName, unitId, clientId, type: 'FG' })
      .expect(204);
    const itemPage = await admin(
      'get',
      `/api/items?q=${encodeURIComponent(itemName)}`,
    ).expect(200);
    const [item] = (itemPage.body as Page<{ id: string; code: string }>).data;

    const buyerPoNo = nextName('PO');
    const created = await admin('post', '/api/orders')
      .send({
        clientId,
        orderDate: vnDate(),
        dueDate: vnDate(30),
        buyerPoNo,
        status: 'PENDING_CONFIRMATION',
        items: [{ itemId: item.id, quantity: options.orderQuantity }],
      })
      .expect(201);
    const order = created.body as { id: string; code: string };
    const orderItems = await admin(
      'get',
      `/api/orders/${order.id}/items`,
    ).expect(200);
    const [orderItem] = orderItems.body as { id: string }[];
    await admin('post', `/api/orders/${order.id}/approve`).expect(204);

    if (options.stockQuantity > 0) {
      await adjustStock(item.id, 'INCREASE', options.stockQuantity);
    }

    let jobId: string | null = null;
    if (options.approveProduction) {
      const productionOrders = await admin(
        'get',
        `/api/production-orders?clientId=${clientId}&limit=100`,
      ).expect(200);
      const productionOrder = (
        productionOrders.body as Page<{ id: string; order: { id: string } }>
      ).data.find((candidate) => candidate.order.id === order.id);
      await admin(
        'post',
        `/api/production-orders/${productionOrder?.id}/approve`,
      ).expect(200);
      const pickerLines = await admin(
        'get',
        `/api/outbound-orders/unfulfilled-order-items?clientId=${clientId}&poNo=${buyerPoNo}`,
      ).expect(200);
      jobId =
        (pickerLines.body as Page<{ job: { id: string } | null }>).data[0]?.job
          ?.id ?? null;
    }

    return {
      itemId: item.id,
      itemCode: item.code,
      itemName,
      orderId: order.id,
      orderCode: order.code,
      orderItemId: orderItem.id,
      buyerPoNo,
      jobId,
    };
  };

  const lineBody = (line: LineInput) => ({
    orderItemId: line.product.orderItemId,
    itemId: line.product.itemId,
    productionJobId: line.jobId ?? null,
    quantity: line.quantity,
  });

  const outboundOrderBody = (
    clientId: string,
    lines: LineInput[],
    overrides: Record<string, unknown> = {},
  ) => ({
    clientId,
    fulfillmentDate: vnDate(10),
    fulfillmentType: 'STANDARD',
    items: lines.map(lineBody),
    ...overrides,
  });

  // `POST /outbound-orders` trả 204 không body: đọc lại phiếu mới nhất của khách (list sắp theo
  // `createdAt` giảm dần, mỗi file dùng khách riêng nên phiếu đầu là phiếu vừa tạo).
  const createOutboundOrder = async (
    clientId: string,
    lines: LineInput[],
    overrides: Record<string, unknown> = {},
  ) => {
    await admin('post', '/api/outbound-orders')
      .send(outboundOrderBody(clientId, lines, overrides))
      .expect(204);
    const outboundOrders = await admin(
      'get',
      `/api/outbound-orders?clientId=${clientId}&limit=1`,
    ).expect(200);
    return (outboundOrders.body as Page<OutboundOrder>).data[0];
  };

  const getOutboundOrder = async (outboundOrderId: string) => {
    const response = await admin(
      'get',
      `/api/outbound-orders/${outboundOrderId}`,
    ).expect(200);
    return response.body as OutboundOrder;
  };

  const getOutboundLines = async (outboundOrderId: string) => {
    const response = await admin(
      'get',
      `/api/outbound-orders/${outboundOrderId}/items`,
    ).expect(200);
    return response.body as OutboundLine[];
  };

  const send = (outboundOrderId: string) =>
    admin('post', `/api/outbound-orders/${outboundOrderId}/send`);
  const approve = (outboundOrderId: string) =>
    admin('post', `/api/outbound-orders/${outboundOrderId}/approve`);
  const cancel = (outboundOrderId: string) =>
    admin('post', `/api/outbound-orders/${outboundOrderId}/cancel`);

  const sendAndApprove = async (outboundOrderId: string) => {
    await send(outboundOrderId).expect(204);
    await approve(outboundOrderId).expect(204);
  };

  // Giao thật: thủ kho ghi sổ phiếu xuất SALES sinh lúc duyệt thì DO mới thành DELIVERED.
  const deliver = async (outboundOrderId: string) => {
    await sendAndApprove(outboundOrderId);
    const detail = await getOutboundOrder(outboundOrderId);
    await admin(
      'post',
      `/api/inventory-issues/${detail.inventoryIssue?.id}/post`,
    )
      .send({})
      .expect(204);
  };

  const startApp = async () => {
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

    const loginResponse = await login('admin').expect(200);
    adminToken = (loginResponse.body as { accessToken: string }).accessToken;

    const units = await admin('get', '/api/units').expect(200);
    unitId = (units.body as { id: string }[])[0].id;
    const clientGroups = await request(app.getHttpServer())
      .get('/api/client-groups')
      .expect(200);
    clientGroupId = (clientGroups.body as { data: { id: string }[] }).data[0]
      .id;
  };

  // Dữ liệu chung của file: hai khách có DO ở đủ trạng thái, khách thứ ba không có DO nào.
  let clientAId: string;
  let clientBId: string;
  let clientEmptyId: string;
  let productA: Product;
  let productB: Product;
  let productC: Product;
  let draftA: OutboundOrder;
  let pendingNearA: OutboundOrder;
  let pendingOverdueA: OutboundOrder;
  let deliveredInvoicedB: OutboundOrder;
  let deliveredB: OutboundOrder;
  let cancelledB: OutboundOrder;
  let readerToken: string;

  const getOutboundOrders = async (query: string) => {
    const response = await admin('get', `/api/outbound-orders?${query}`).expect(
      200,
    );
    return response.body as Page<OutboundOrder>;
  };
  const codesOf = (outboundOrders: OutboundOrder[]) =>
    outboundOrders.map((outboundOrder) => outboundOrder.code).sort();

  beforeAll(async () => {
    await startApp();
    clientAId = await createClient('KA');
    clientBId = await createClient('KB');
    clientEmptyId = await createClient('KC');

    productA = await createProduct(clientAId, {
      orderQuantity: 10,
      stockQuantity: 50,
      approveProduction: true,
    });
    productB = await createProduct(clientBId, {
      orderQuantity: 20,
      stockQuantity: 50,
    });
    productC = await createProduct(clientAId, {
      orderQuantity: 5,
      stockQuantity: 0,
    });

    draftA = await createOutboundOrder(
      clientAId,
      [
        { product: productA, quantity: 3 },
        { product: productA, quantity: 1 },
      ],
      {
        fulfillmentDate: vnDate(10),
        fulfillmentType: 'STANDARD',
        note: 'Ghi chú phiếu A1',
        deliveryAddress: 'Kho khách A',
        receiverName: 'Người nhận A',
        receiverPhone: '0900000001',
        vehicle: '51C-123.45',
      },
    );
    pendingNearA = await createOutboundOrder(
      clientAId,
      [{ product: productA, quantity: 2 }],
      { fulfillmentDate: vnDate(3), fulfillmentType: 'EXPRESS' },
    );
    await sendAndApprove(pendingNearA.id);
    pendingOverdueA = await createOutboundOrder(
      clientAId,
      [{ product: productA, quantity: 1 }],
      { fulfillmentDate: vnDate(-2), fulfillmentType: 'STANDARD' },
    );
    await sendAndApprove(pendingOverdueA.id);

    deliveredInvoicedB = await createOutboundOrder(
      clientBId,
      [{ product: productB, quantity: 5 }],
      { fulfillmentDate: vnDate(20), fulfillmentType: 'PICKUP' },
    );
    await deliver(deliveredInvoicedB.id);
    await admin(
      'patch',
      `/api/outbound-orders/${deliveredInvoicedB.id}/invoice`,
    )
      .send({ invoiceNo: `HD-${codeSuffix}`, invoiceDate: vnDate() })
      .expect(204);
    deliveredB = await createOutboundOrder(
      clientBId,
      [{ product: productB, quantity: 4 }],
      { fulfillmentDate: vnDate(25), fulfillmentType: 'STANDARD' },
    );
    await deliver(deliveredB.id);
    cancelledB = await createOutboundOrder(
      clientBId,
      [{ product: productB, quantity: 1 }],
      { fulfillmentDate: vnDate(30), fulfillmentType: 'STANDARD' },
    );
    await cancel(cancelledB.id).expect(204);

    readerToken = await createTokenWithPermissions(['outbound:read']);
  }, 120_000);

  afterAll(async () => {
    await app.close();
  });

  describe('authentication and permissions', () => {
    const anyId = '00000000-0000-4000-8000-000000000000';
    const routes = [
      ['get', '/api/outbound-orders'],
      ['get', '/api/outbound-orders/stats'],
      ['get', '/api/outbound-orders/pending-delivery'],
      ['get', '/api/outbound-orders/unfulfilled-order-items'],
      ['get', '/api/outbound-orders/export'],
      ['get', `/api/outbound-orders/${anyId}`],
      ['get', `/api/outbound-orders/${anyId}/items`],
      ['get', `/api/outbound-orders/${anyId}/export-pdf`],
      ['post', '/api/outbound-orders'],
      ['patch', `/api/outbound-orders/${anyId}`],
      ['post', `/api/outbound-orders/${anyId}/send`],
      ['post', `/api/outbound-orders/${anyId}/approve`],
      ['post', `/api/outbound-orders/${anyId}/reject`],
      ['patch', `/api/outbound-orders/${anyId}/invoice`],
      ['post', `/api/outbound-orders/${anyId}/cancel`],
      ['delete', `/api/outbound-orders/${anyId}`],
    ] as const;

    it.each(routes)('rejects %s %s without a token with 401', (method, path) =>
      request(app.getHttpServer())[method](path).expect(401),
    );

    it.each(routes)(
      'rejects %s %s with a garbage token with 401',
      (method, path) =>
        request(app.getHttpServer())
          [method](path)
          .set('Authorization', 'Bearer not-a-token')
          .expect(401),
    );

    it.each(routes.filter(([method]) => method !== 'get'))(
      'rejects a read-only user on %s %s with 403',
      async (method, path) => {
        await authorized(readerToken, method, path).expect(403);
      },
    );

    it('lets a read-only user read the list and the detail', async () => {
      await authorized(readerToken, 'get', '/api/outbound-orders').expect(200);
      await authorized(
        readerToken,
        'get',
        `/api/outbound-orders/${draftA.id}`,
      ).expect(200);
    });

    // Quyền đúng thì guard cho qua: id không tồn tại cho 404 `E195`, body rỗng cho 422, không phải 403.
    it.each([
      ['outbound:create', 'post', '/api/outbound-orders', 422],
      ['outbound:update', 'patch', `/api/outbound-orders/${anyId}`, 422],
      ['outbound:update', 'post', `/api/outbound-orders/${anyId}/send`, 404],
      ['outbound:update', 'post', `/api/outbound-orders/${anyId}/cancel`, 404],
      [
        'outbound:approve',
        'post',
        `/api/outbound-orders/${anyId}/approve`,
        404,
      ],
      ['outbound:approve', 'post', `/api/outbound-orders/${anyId}/reject`, 422],
      [
        'outbound:invoice',
        'patch',
        `/api/outbound-orders/${anyId}/invoice`,
        422,
      ],
      ['outbound:delete', 'delete', `/api/outbound-orders/${anyId}`, 404],
    ] as const)(
      'lets a user with only %s through on %s %s (%i)',
      async (permission, method, path, expectedStatus) => {
        const token = await createTokenWithPermissions([permission]);

        await authorized(token, method, path).expect(expectedStatus);
      },
    );

    it('rejects a user holding only outbound:create on send, approve and delete', async () => {
      const token = await createTokenWithPermissions(['outbound:create']);

      await authorized(
        token,
        'post',
        `/api/outbound-orders/${draftA.id}/send`,
      ).expect(403);
      await authorized(
        token,
        'post',
        `/api/outbound-orders/${draftA.id}/approve`,
      ).expect(403);
      await authorized(
        token,
        'delete',
        `/api/outbound-orders/${draftA.id}`,
      ).expect(403);
      expect((await getOutboundOrder(draftA.id)).status).toBe('DRAFT');
    });
  });

  describe('request validation', () => {
    const validLine = () => lineBody({ product: productA, quantity: 1 });
    const validBody = () =>
      outboundOrderBody(clientAId, [{ product: productA, quantity: 1 }]);

    it.each([
      [
        'clientId missing',
        (body: Record<string, unknown>) => ({ ...body, clientId: undefined }),
      ],
      [
        'clientId not a uuid',
        (body: Record<string, unknown>) => ({ ...body, clientId: 'abc' }),
      ],
      [
        'fulfillmentDate missing',
        (body: Record<string, unknown>) => ({
          ...body,
          fulfillmentDate: undefined,
        }),
      ],
      [
        'fulfillmentDate not a date',
        (body: Record<string, unknown>) => ({
          ...body,
          fulfillmentDate: 'tomorrow',
        }),
      ],
      [
        'fulfillmentType outside the enum',
        (body: Record<string, unknown>) => ({
          ...body,
          fulfillmentType: 'DRONE',
        }),
      ],
      [
        'items missing',
        (body: Record<string, unknown>) => ({ ...body, items: undefined }),
      ],
      [
        'note over 500 characters',
        (body: Record<string, unknown>) => ({ ...body, note: 'x'.repeat(501) }),
      ],
      [
        'deliveryAddress over 500 characters',
        (body: Record<string, unknown>) => ({
          ...body,
          deliveryAddress: 'x'.repeat(501),
        }),
      ],
      [
        'receiverName over 255 characters',
        (body: Record<string, unknown>) => ({
          ...body,
          receiverName: 'x'.repeat(256),
        }),
      ],
      [
        'receiverPhone over 30 characters',
        (body: Record<string, unknown>) => ({
          ...body,
          receiverPhone: '1'.repeat(31),
        }),
      ],
      [
        'vehicle over 255 characters',
        (body: Record<string, unknown>) => ({
          ...body,
          vehicle: 'x'.repeat(256),
        }),
      ],
      [
        'line quantity zero',
        (body: Record<string, unknown>) => ({
          ...body,
          items: [{ ...validLine(), quantity: 0 }],
        }),
      ],
      [
        'line quantity negative',
        (body: Record<string, unknown>) => ({
          ...body,
          items: [{ ...validLine(), quantity: -1 }],
        }),
      ],
      [
        'line quantity not a number',
        (body: Record<string, unknown>) => ({
          ...body,
          items: [{ ...validLine(), quantity: 'many' }],
        }),
      ],
      [
        'line orderItemId not a uuid',
        (body: Record<string, unknown>) => ({
          ...body,
          items: [{ ...validLine(), orderItemId: '1' }],
        }),
      ],
      [
        'line itemId missing',
        (body: Record<string, unknown>) => ({
          ...body,
          items: [{ ...validLine(), itemId: undefined }],
        }),
      ],
      [
        'line note over 500 characters',
        (body: Record<string, unknown>) => ({
          ...body,
          items: [{ ...validLine(), note: 'x'.repeat(501) }],
        }),
      ],
    ])('rejects a create body with %s with 422', async (_label, mutate) => {
      const before = (await getOutboundOrders(`clientId=${clientAId}`))
        .pagination.totalRecords;

      await admin('post', '/api/outbound-orders')
        .send(mutate(validBody()))
        .expect(422);

      expect(
        (await getOutboundOrders(`clientId=${clientAId}`)).pagination
          .totalRecords,
      ).toBe(before);
    });

    it('drops unknown fields such as status on create', async () => {
      await admin('post', '/api/outbound-orders')
        .send({ ...validBody(), status: 'DELIVERED', code: 'HACK-1' })
        .expect(204);

      const [created] = (
        await getOutboundOrders(`clientId=${clientAId}&limit=1`)
      ).data;
      expect(created.status).toBe('DRAFT');
      expect(created.code).not.toBe('HACK-1');
      await admin('delete', `/api/outbound-orders/${created.id}`).expect(204);
    });

    it.each([
      ['limit zero', 'limit=0'],
      ['page zero', 'page=0'],
      ['limit not a number', 'limit=abc'],
      ['order outside the enum', 'order=SIDEWAYS'],
    ])('rejects a list query with %s with 422', async (_label, query) => {
      await admin('get', `/api/outbound-orders?${query}`).expect(422);
    });

    it.each([
      ['status outside the enum', 'status=SHIPPED'],
      ['fulfillmentType outside the enum', 'fulfillmentType=DRONE'],
      ['invoiceStatus outside the enum', 'invoiceStatus=PAID'],
      ['clientId not a uuid', 'clientId=abc'],
      ['startDate not a date', 'startDate=yesterday'],
    ])(
      'rejects a list, stats or export query with %s with 422',
      async (_label, query) => {
        await admin('get', `/api/outbound-orders?${query}`).expect(422);
        await admin('get', `/api/outbound-orders/export?${query}`).expect(422);
      },
    );

    it.each([
      ['daysAhead above 60', 'daysAhead=61'],
      ['daysAhead negative', 'daysAhead=-1'],
      ['daysAhead not an integer', 'daysAhead=1.5'],
      ['limit zero', 'limit=0'],
      ['limit above 50', 'limit=51'],
    ])(
      'rejects a pending-delivery query with %s with 422',
      async (_label, query) => {
        await admin(
          'get',
          `/api/outbound-orders/pending-delivery?${query}`,
        ).expect(422);
      },
    );

    // `ParseUUIDPipe` của path param trả 400, không qua `exceptionFactory` của body nên không phải 422.
    it('rejects a non-uuid id with 400', async () => {
      await admin('get', '/api/outbound-orders/not-a-uuid').expect(400);
      await admin('post', '/api/outbound-orders/not-a-uuid/send').expect(400);
      await admin('delete', '/api/outbound-orders/not-a-uuid').expect(400);
    });

    it.each([
      ['reason missing', {}],
      ['reason empty', { reason: '' }],
      ['reason over 1000 characters', { reason: 'x'.repeat(1001) }],
    ])('rejects a reject body with %s with 422', async (_label, body) => {
      await admin('post', `/api/outbound-orders/${draftA.id}/reject`)
        .send(body)
        .expect(422);
    });

    it.each([
      ['invoiceNo missing', { invoiceDate: '2026-12-01' }],
      ['invoiceNo blank', { invoiceNo: '   ', invoiceDate: '2026-12-01' }],
      [
        'invoiceNo over 100 characters',
        { invoiceNo: 'x'.repeat(101), invoiceDate: '2026-12-01' },
      ],
      ['invoiceDate missing', { invoiceNo: 'HD-1' }],
      ['invoiceDate not a date', { invoiceNo: 'HD-1', invoiceDate: 'soon' }],
    ])('rejects an invoice body with %s with 422', async (_label, body) => {
      await admin('patch', `/api/outbound-orders/${deliveredB.id}/invoice`)
        .send(body)
        .expect(422);

      expect((await getOutboundOrder(deliveredB.id)).invoiceStatus).toBe(
        'NOT_ISSUED',
      );
    });
  });

  describe('list', () => {
    it('returns the fields the list screen shows', async () => {
      const clientAPage = await getOutboundOrders(
        `clientId=${clientAId}&limit=50`,
      );

      const listed = clientAPage.data.find(
        (outboundOrder) => outboundOrder.id === draftA.id,
      );
      expect(listed).toMatchObject({
        code: draftA.code,
        status: 'DRAFT',
        fulfillmentType: 'STANDARD',
        fulfillmentDate: expect.stringContaining(vnDate(10)) as string,
        client: expect.objectContaining({ id: clientAId }) as unknown,
        orderCodes: [productA.orderCode],
        buyerPoNos: [productA.buyerPoNo],
        totalQuantity: 4,
        note: 'Ghi chú phiếu A1',
        invoiceStatus: 'NOT_ISSUED',
        invoiceNo: null,
        invoiceDate: null,
      });
    });

    it('filters by client and counts only that client', async () => {
      const clientA = await getOutboundOrders(`clientId=${clientAId}`);
      const clientB = await getOutboundOrders(`clientId=${clientBId}`);
      const clientEmpty = await getOutboundOrders(`clientId=${clientEmptyId}`);

      expect(codesOf(clientA.data)).toEqual(
        codesOf([draftA, pendingNearA, pendingOverdueA]),
      );
      expect(clientA.pagination.totalRecords).toBe(3);
      expect(codesOf(clientB.data)).toEqual(
        codesOf([deliveredInvoicedB, deliveredB, cancelledB]),
      );
      expect(clientEmpty.data).toEqual([]);
      expect(clientEmpty.pagination.totalRecords).toBe(0);
    });

    it.each([
      ['DRAFT', () => [draftA]],
      ['PENDING_DELIVERY', () => [pendingNearA, pendingOverdueA]],
      ['DELIVERED', () => [deliveredInvoicedB, deliveredB]],
      ['CANCELLED', () => [cancelledB]],
    ])('filters by status %s', async (status, expectedOrders) => {
      const matched = await getOutboundOrders(
        `status=${status}&clientId=${clientAId}`,
      );
      const matchedB = await getOutboundOrders(
        `status=${status}&clientId=${clientBId}`,
      );

      expect(codesOf([...matched.data, ...matchedB.data])).toEqual(
        codesOf(expectedOrders()),
      );
    });

    it('returns nothing for a status no document of the client has', async () => {
      const rejected = await getOutboundOrders(
        `status=REJECTED&clientId=${clientAId}`,
      );

      expect(rejected.data).toEqual([]);
      expect(rejected.pagination.totalRecords).toBe(0);
    });

    it.each([
      ['EXPRESS', () => [pendingNearA]],
      ['PICKUP', () => [deliveredInvoicedB]],
    ])(
      'filters by fulfillmentType %s',
      async (fulfillmentType, expectedOrders) => {
        const matched = await getOutboundOrders(
          `fulfillmentType=${fulfillmentType}&clientId=${clientAId}`,
        );
        const matchedB = await getOutboundOrders(
          `fulfillmentType=${fulfillmentType}&clientId=${clientBId}`,
        );

        expect(codesOf([...matched.data, ...matchedB.data])).toEqual(
          codesOf(expectedOrders()),
        );
      },
    );

    it('filters by fulfillment date range with both ends inclusive', async () => {
      const from = await getOutboundOrders(
        `clientId=${clientBId}&startDate=${vnDate(25)}`,
      );
      const to = await getOutboundOrders(
        `clientId=${clientBId}&endDate=${vnDate(25)}`,
      );
      const between = await getOutboundOrders(
        `clientId=${clientBId}&startDate=${vnDate(20)}&endDate=${vnDate(25)}`,
      );
      const exactDay = await getOutboundOrders(
        `clientId=${clientBId}&startDate=${vnDate(25)}&endDate=${vnDate(25)}`,
      );

      expect(codesOf(from.data)).toEqual(codesOf([deliveredB, cancelledB]));
      expect(codesOf(to.data)).toEqual(
        codesOf([deliveredInvoicedB, deliveredB]),
      );
      expect(codesOf(between.data)).toEqual(
        codesOf([deliveredInvoicedB, deliveredB]),
      );
      expect(codesOf(exactDay.data)).toEqual(codesOf([deliveredB]));
    });

    it('filters by invoice status', async () => {
      const issued = await getOutboundOrders(
        `clientId=${clientBId}&invoiceStatus=ISSUED`,
      );
      const notIssued = await getOutboundOrders(
        `clientId=${clientBId}&invoiceStatus=NOT_ISSUED`,
      );
      const notIssuedDelivered = await getOutboundOrders(
        `clientId=${clientBId}&invoiceStatus=NOT_ISSUED&status=DELIVERED`,
      );

      expect(issued.data).toHaveLength(1);
      expect(issued.data[0]).toMatchObject({
        code: deliveredInvoicedB.code,
        invoiceStatus: 'ISSUED',
        invoiceNo: `HD-${codeSuffix}`,
      });
      // DO chưa giao luôn NOT_ISSUED nên "chưa xuất" phải kèm status=DELIVERED mới chỉ ra DO đã giao.
      expect(codesOf(notIssued.data)).toEqual(
        codesOf([deliveredB, cancelledB]),
      );
      expect(codesOf(notIssuedDelivered.data)).toEqual(codesOf([deliveredB]));
    });

    it('searches the code case-insensitively and by fragment', async () => {
      const upper = await getOutboundOrders(`q=${draftA.code}`);
      const lower = await getOutboundOrders(`q=${draftA.code.toLowerCase()}`);
      const none = await getOutboundOrders('q=DO-khong-ton-tai-zzz');

      expect(codesOf(upper.data)).toEqual([draftA.code]);
      expect(codesOf(lower.data)).toEqual([draftA.code]);
      expect(none.data).toEqual([]);
      expect(none.pagination.totalRecords).toBe(0);
    });

    it('filters by customer PO or sales order code of a line', async () => {
      const byBuyerPo = await getOutboundOrders(`poNo=${productA.buyerPoNo}`);
      const byOrderCode = await getOutboundOrders(`poNo=${productB.orderCode}`);
      const noMatch = await getOutboundOrders(`poNo=${productC.buyerPoNo}`);

      expect(codesOf(byBuyerPo.data)).toEqual(
        codesOf([draftA, pendingNearA, pendingOverdueA]),
      );
      expect(codesOf(byOrderCode.data)).toEqual(
        codesOf([deliveredInvoicedB, deliveredB, cancelledB]),
      );
      expect(noMatch.data).toEqual([]);
    });

    it('filters by item code and item name of a line', async () => {
      const byCode = await getOutboundOrders(
        `itemCode=${productB.itemCode}&clientId=${clientBId}`,
      );
      const byName = await getOutboundOrders(
        `itemName=${encodeURIComponent(productA.itemName)}`,
      );

      expect(codesOf(byCode.data)).toEqual(
        codesOf([deliveredInvoicedB, deliveredB, cancelledB]),
      );
      expect(codesOf(byName.data)).toEqual(
        codesOf([draftA, pendingNearA, pendingOverdueA]),
      );
    });

    it('requires the line filters to match the same line', async () => {
      const mixedLines = await getOutboundOrders(
        `poNo=${productA.buyerPoNo}&itemName=${encodeURIComponent(productB.itemName)}`,
      );

      expect(mixedLines.data).toEqual([]);
    });

    it('counts a multi-line document once and sums its quantity', async () => {
      const matched = await getOutboundOrders(
        `poNo=${productA.buyerPoNo}&clientId=${clientAId}`,
      );

      expect(matched.pagination.totalRecords).toBe(3);
      expect(
        matched.data.find((outboundOrder) => outboundOrder.id === draftA.id)
          ?.totalQuantity,
      ).toBe(4);
    });

    it('paginates with page and limit and reports totals', async () => {
      const firstPage = await getOutboundOrders(
        `clientId=${clientBId}&limit=2&page=1`,
      );
      const secondPage = await getOutboundOrders(
        `clientId=${clientBId}&limit=2&page=2`,
      );
      const beyondLastPage = await getOutboundOrders(
        `clientId=${clientBId}&limit=2&page=3`,
      );

      expect(firstPage.data).toHaveLength(2);
      expect(firstPage.pagination).toMatchObject({
        limit: 2,
        currentPage: 1,
        totalRecords: 3,
        totalPages: 2,
      });
      expect(secondPage.data).toHaveLength(1);
      expect(secondPage.pagination.currentPage).toBe(2);
      expect(beyondLastPage.data).toEqual([]);
      expect(codesOf([...firstPage.data, ...secondPage.data])).toEqual(
        codesOf([deliveredInvoicedB, deliveredB, cancelledB]),
      );
    });

    it('lists the newest document first whatever the order parameter says', async () => {
      const ascending = await getOutboundOrders(
        `clientId=${clientBId}&order=ASC`,
      );
      const descending = await getOutboundOrders(
        `clientId=${clientBId}&order=DESC`,
      );

      const expectedOrder = [
        cancelledB.code,
        deliveredB.code,
        deliveredInvoicedB.code,
      ];
      expect(ascending.data.map((outboundOrder) => outboundOrder.code)).toEqual(
        expectedOrder,
      );
      expect(
        descending.data.map((outboundOrder) => outboundOrder.code),
      ).toEqual(expectedOrder);
    });
  });

  describe('stats', () => {
    it('counts all documents and the delivered ones without an invoice', async () => {
      const response = await admin(
        'get',
        `/api/outbound-orders/stats?clientId=${clientBId}`,
      ).expect(200);

      expect(response.body).toEqual({ total: 3, notInvoiced: 1 });
    });

    it('ignores the status filter so a card does not change when clicked', async () => {
      const response = await admin(
        'get',
        `/api/outbound-orders/stats?clientId=${clientBId}&status=CANCELLED&invoiceStatus=ISSUED`,
      ).expect(200);

      expect(response.body).toEqual({ total: 3, notInvoiced: 1 });
    });

    it('applies the shared filters', async () => {
      const clientA = await admin(
        'get',
        `/api/outbound-orders/stats?clientId=${clientAId}`,
      ).expect(200);
      const pickup = await admin(
        'get',
        `/api/outbound-orders/stats?clientId=${clientBId}&fulfillmentType=PICKUP`,
      ).expect(200);
      const fromDay25 = await admin(
        'get',
        `/api/outbound-orders/stats?clientId=${clientBId}&startDate=${vnDate(25)}`,
      ).expect(200);
      const byCode = await admin(
        'get',
        `/api/outbound-orders/stats?q=${deliveredB.code}`,
      ).expect(200);
      const byLine = await admin(
        'get',
        `/api/outbound-orders/stats?poNo=${productB.buyerPoNo}`,
      ).expect(200);
      const empty = await admin(
        'get',
        `/api/outbound-orders/stats?clientId=${clientEmptyId}`,
      ).expect(200);

      expect(clientA.body).toEqual({ total: 3, notInvoiced: 0 });
      expect(pickup.body).toEqual({ total: 1, notInvoiced: 0 });
      expect(fromDay25.body).toEqual({ total: 2, notInvoiced: 1 });
      expect(byCode.body).toEqual({ total: 1, notInvoiced: 1 });
      expect(byLine.body).toEqual({ total: 3, notInvoiced: 1 });
      expect(empty.body).toEqual({ total: 0, notInvoiced: 0 });
    });
  });

  describe('detail and lines', () => {
    it('returns the header with the people and the linked issue', async () => {
      const draft = await getOutboundOrder(draftA.id);
      const pending = await getOutboundOrder(pendingNearA.id);

      expect(draft).toMatchObject({
        id: draftA.id,
        code: draftA.code,
        status: 'DRAFT',
        note: 'Ghi chú phiếu A1',
        deliveryAddress: 'Kho khách A',
        receiverName: 'Người nhận A',
        receiverPhone: '0900000001',
        vehicle: '51C-123.45',
        inventoryIssue: null,
        sentAt: null,
        approvedAt: null,
        rejectionReason: null,
      });
      expect(pending.inventoryIssue).toMatchObject({
        code: expect.stringMatching(/^PXK-\d{4}-\d{5}$/) as string,
        status: 'DRAFT',
      });
      expect(pending.approvedAt).not.toBeNull();
      expect(pending.sentAt).not.toBeNull();
    });

    it('returns 404 E195 for an unknown id on detail and lines', async () => {
      const unknownId = '11111111-1111-4111-8111-111111111111';

      const detail = await admin(
        'get',
        `/api/outbound-orders/${unknownId}`,
      ).expect(404);
      const lines = await admin(
        'get',
        `/api/outbound-orders/${unknownId}/items`,
      ).expect(404);

      expect(errorCodeOf(detail)).toBe(ErrorCode.E195);
      expect(errorCodeOf(lines)).toBe(ErrorCode.E195);
    });

    it('returns the lines in input order with quantities and stock columns', async () => {
      const lines = await getOutboundLines(draftA.id);

      expect(lines.map((line) => line.quantity)).toEqual([3, 1]);
      // Phiếu đang xem không tự trừ vào "Đã giữ"; DO khác của cùng mặt hàng (2 + 1) thì có.
      expect(lines[0]).toMatchObject({
        orderItemId: productA.orderItemId,
        orderedQuantity: 10,
        issuedQuantity: 0,
        onHandQuantity: 50,
        heldQuantity: 3,
        availableQuantity: 47,
        item: expect.objectContaining({ id: productA.itemId }) as unknown,
      });
    });
  });

  describe('pending delivery', () => {
    const getPending = async (query = '') => {
      const response = await admin(
        'get',
        `/api/outbound-orders/pending-delivery?limit=50${query}`,
      ).expect(200);
      return response.body as {
        id: string;
        code: string;
        clientName: string;
        fulfillmentDate: string;
        daysRemaining: number;
      }[];
    };

    it('lists approved documents due within the default window, overdue ones included', async () => {
      const pendingDeliveries = await getPending();

      const near = pendingDeliveries.find(
        (entry) => entry.id === pendingNearA.id,
      );
      const overdue = pendingDeliveries.find(
        (entry) => entry.id === pendingOverdueA.id,
      );
      expect(near).toMatchObject({
        code: pendingNearA.code,
        fulfillmentDate: vnDate(3),
        daysRemaining: 3,
      });
      expect(overdue).toMatchObject({
        fulfillmentDate: vnDate(-2),
        daysRemaining: -2,
      });
    });

    it('narrows to documents due within daysAhead', async () => {
      const twoDays = (await getPending('&daysAhead=2')).map(
        (entry) => entry.id,
      );
      const threeDays = (await getPending('&daysAhead=3')).map(
        (entry) => entry.id,
      );

      expect(twoDays).toContain(pendingOverdueA.id);
      expect(twoDays).not.toContain(pendingNearA.id);
      expect(threeDays).toContain(pendingNearA.id);
    });

    it('leaves out documents that are not waiting for the warehouse', async () => {
      const pendingIds = (await getPending('&daysAhead=60')).map(
        (entry) => entry.id,
      );

      expect(pendingIds).not.toContain(draftA.id);
      expect(pendingIds).not.toContain(deliveredB.id);
      expect(pendingIds).not.toContain(cancelledB.id);
    });

    it('sorts by due date, then respects limit', async () => {
      const pendingDeliveries = await getPending('&daysAhead=60');
      const dates = pendingDeliveries.map((entry) => entry.fulfillmentDate);

      expect(dates).toEqual([...dates].sort());
      const limited = await admin(
        'get',
        '/api/outbound-orders/pending-delivery?limit=1',
      ).expect(200);
      expect(limited.body as unknown[]).toHaveLength(1);
    });
  });

  describe('unfulfilled order lines', () => {
    const getPicker = async (query: string) => {
      const response = await admin(
        'get',
        `/api/outbound-orders/unfulfilled-order-items?${query}`,
      ).expect(200);
      return response.body as Page<{
        orderItemId: string;
        order: { id: string; buyerPoNo: string | null };
        job: { id: string; code: string } | null;
        orderedQuantity: number;
        issuedQuantity: number;
        onHandQuantity: number;
        heldQuantity: number;
        availableQuantity: number;
      }>;
    };

    it('lists the open lines of a client with stock, held and available columns', async () => {
      const picker = await getPicker(`clientId=${clientAId}`);

      expect(picker.data.map((line) => line.orderItemId).sort()).toEqual(
        [productA.orderItemId, productC.orderItemId].sort(),
      );
      const lineA = picker.data.find(
        (line) => line.orderItemId === productA.orderItemId,
      );
      // Giữ chỗ gồm cả DO nháp: 3 + 1 (nháp) + 2 + 1 (chờ xuất).
      expect(lineA).toMatchObject({
        orderedQuantity: 10,
        issuedQuantity: 0,
        onHandQuantity: 50,
        heldQuantity: 7,
        availableQuantity: 43,
        job: { id: productA.jobId },
      });
    });

    it('does not count a document being edited as held when it is excluded', async () => {
      const picker = await getPicker(
        `clientId=${clientAId}&excludeOutboundOrderId=${draftA.id}`,
      );

      const lineA = picker.data.find(
        (line) => line.orderItemId === productA.orderItemId,
      );
      expect(lineA).toMatchObject({ heldQuantity: 3, availableQuantity: 47 });
    });

    it('keeps a line with delivered quantity below the ordered quantity', async () => {
      const picker = await getPicker(`clientId=${clientBId}`);

      expect(picker.data).toHaveLength(1);
      expect(picker.data[0]).toMatchObject({
        orderItemId: productB.orderItemId,
        orderedQuantity: 20,
        issuedQuantity: 9,
      });
    });

    it('filters by customer PO, order code, job code and item keyword', async () => {
      const byPo = await getPicker(`poNo=${productA.buyerPoNo}`);
      const byOrderCode = await getPicker(`poNo=${productC.orderCode}`);
      const byJob = await getPicker(
        `clientId=${clientAId}&jobCode=${encodeURIComponent(
          (await getPicker(`poNo=${productA.buyerPoNo}`)).data[0].job?.code ??
            'none',
        )}`,
      );
      const byItemCode = await getPicker(
        `itemKeyword=${productC.itemCode}&clientId=${clientAId}`,
      );
      const byItemName = await getPicker(
        `itemKeyword=${encodeURIComponent(productA.itemName)}`,
      );

      expect(byPo.data.map((line) => line.orderItemId)).toEqual([
        productA.orderItemId,
      ]);
      expect(byOrderCode.data.map((line) => line.orderItemId)).toEqual([
        productC.orderItemId,
      ]);
      expect(byJob.data.map((line) => line.orderItemId)).toEqual([
        productA.orderItemId,
      ]);
      expect(byItemCode.data.map((line) => line.orderItemId)).toContain(
        productC.orderItemId,
      );
      expect(byItemName.data.map((line) => line.orderItemId)).toEqual([
        productA.orderItemId,
      ]);
    });

    it('keeps only deliverable lines when deliverableOnly is set', async () => {
      const everything = await getPicker(`clientId=${clientAId}`);
      const deliverable = await getPicker(
        `clientId=${clientAId}&deliverableOnly=true`,
      );

      expect(everything.data.map((line) => line.orderItemId)).toContain(
        productC.orderItemId,
      );
      expect(deliverable.data.map((line) => line.orderItemId)).toEqual([
        productA.orderItemId,
      ]);
      expect(deliverable.pagination.totalRecords).toBe(1);
    });

    it('paginates and keeps the total in step with the filter', async () => {
      const firstPage = await getPicker(`clientId=${clientAId}&limit=1&page=1`);
      const secondPage = await getPicker(
        `clientId=${clientAId}&limit=1&page=2`,
      );

      expect(firstPage.data).toHaveLength(1);
      expect(secondPage.data).toHaveLength(1);
      expect(firstPage.pagination).toMatchObject({
        totalRecords: 2,
        totalPages: 2,
      });
      expect(firstPage.data[0].orderItemId).not.toBe(
        secondPage.data[0].orderItemId,
      );
    });
  });

  describe('Excel export', () => {
    const exportRows = async (query: string) => {
      const response = await admin(
        'get',
        `/api/outbound-orders/export?${query}`,
      )
        .buffer(true)
        .parse((response, callback) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => callback(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(response.headers['content-type']).toContain(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="don-giao-hang-.+\.xlsx"/,
      );
      const workbook = new Workbook();
      await workbook.xlsx.load(Buffer.from(response.body as Buffer) as never);
      const worksheetRows: string[][] = [];
      workbook.worksheets[0].eachRow((worksheetRow) => {
        const cellTexts: string[] = [];
        worksheetRow.eachCell({ includeEmpty: true }, (cell) =>
          cellTexts.push(cell.text),
        );
        worksheetRows.push(cellTexts);
      });
      return worksheetRows;
    };

    it('writes the header row and one row per document of the filter', async () => {
      const [header, ...documents] = await exportRows(`clientId=${clientBId}`);

      expect(header.slice(0, 3)).toEqual([
        'Mã DO',
        'Khách hàng',
        'Mã khách hàng',
      ]);
      expect(documents.map((document) => document[0]).sort()).toEqual(
        codesOf([deliveredInvoicedB, deliveredB, cancelledB]),
      );
    });

    it('labels the status, invoice and quantity columns', async () => {
      const [header, ...documents] = await exportRows(`clientId=${clientBId}`);
      const column = (name: string) => header.indexOf(name);
      const invoiced = documents.find(
        (document) => document[0] === deliveredInvoicedB.code,
      );
      const cancelled = documents.find(
        (document) => document[0] === cancelledB.code,
      );

      expect(invoiced?.[column('Trạng thái')]).toBe('Đã giao');
      expect(invoiced?.[column('Hình thức giao')]).toBe('Khách tự đến lấy');
      expect(invoiced?.[column('Trạng thái hóa đơn')]).toBe('Đã xuất');
      expect(invoiced?.[column('Số hóa đơn')]).toBe(`HD-${codeSuffix}`);
      expect(invoiced?.[column('Số PO')]).toBe(productB.buyerPoNo);
      expect(invoiced?.[column('Tổng SL giao')]).toBe('5');
      expect(cancelled?.[column('Trạng thái')]).toBe('Đã hủy');
      expect(cancelled?.[column('Trạng thái hóa đơn')]).toBe('Chưa xuất');
    });

    it('applies the same filters as the list', async () => {
      const delivered = await exportRows(
        `clientId=${clientBId}&status=DELIVERED`,
      );
      const issued = await exportRows(
        `clientId=${clientBId}&invoiceStatus=ISSUED`,
      );
      const byLine = await exportRows(`poNo=${productA.buyerPoNo}`);
      const byCode = await exportRows(`q=${deliveredB.code.toLowerCase()}`);
      const byDate = await exportRows(
        `clientId=${clientBId}&startDate=${vnDate(25)}&endDate=${vnDate(25)}`,
      );
      const none = await exportRows(`clientId=${clientEmptyId}`);

      expect(delivered).toHaveLength(3);
      expect(issued).toHaveLength(2);
      expect(byLine).toHaveLength(4);
      expect(byCode.slice(1).map((document) => document[0])).toEqual([
        deliveredB.code,
      ]);
      expect(byDate).toHaveLength(2);
      expect(none).toHaveLength(1);
    });

    it('is not paginated', async () => {
      const documents = await exportRows(
        `clientId=${clientBId}&limit=1&page=2`,
      );

      expect(documents).toHaveLength(4);
    });
  });

  describe('PDF export', () => {
    it('returns 404 E195 for an unknown id', async () => {
      const response = await admin(
        'get',
        '/api/outbound-orders/22222222-2222-4222-8222-222222222222/export-pdf',
      ).expect(404);

      expect(errorCodeOf(response)).toBe(ErrorCode.E195);
    });
  });
});
