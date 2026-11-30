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
import { GlobalExceptionFilter } from './../src/filters/global-exception.filter';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

type Method = 'get' | 'post' | 'patch' | 'delete';
type Page<TRecord> = { data: TRecord[] };
type PurchaseOrderLine = {
  id: string;
  quantity: number;
  unitPrice: number | null;
  quotationUnit: string | null;
  quotationQuantity: number | null;
  quantityAdjustmentReason: string | null;
  receivedQuantity: number;
};
type PurchaseOrder = {
  id: string;
  code: string;
  status: string;
  progress: string;
  orderDate: string;
  expectedDate: string | null;
  paymentTerm: string | null;
  note: string | null;
  supplier: { id: string };
  assignedUser: { id: string } | null;
  ordererBy: { id: string } | null;
  orderedAt: string | null;
  cancellerBy: { id: string } | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  quotation: { id: string } | null;
  quotationStatus: string | null;
  items: PurchaseOrderLine[];
  subtotal: number;
  vatPercent: number;
  vatAmount: number;
  otherCost: number;
  totalAmount: number;
  advancePaymentAmount: number;
  advancePaymentNote: string | null;
  balanceDue: number;
  canReopenQuotation: boolean;
  reopenBlockedBy: { id: string; code: string }[];
};
type LineSpec = {
  supplierNumber: 0 | 1;
  quantity: number;
  unitPrice: number;
  leadTimeDays?: number;
  quotationUnit?: string;
  quotationQuantity?: number;
};
type ChainFixture = {
  quotationId: string;
  purchaseOrders: PurchaseOrder[];
};

const unknownId = '00000000-0000-4000-8000-000000000000';

describe('Purchase orders access and validation (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let unitId: string;
  let departmentId: string;
  let supplierIds: string[];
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

  const readPurchaseOrder = async (purchaseOrderId: string) =>
    (await admin('get', `/api/purchase-orders/${purchaseOrderId}`).expect(200))
      .body as PurchaseOrder;

  // Role và user chỉ có đúng các quyền cần kiểm, tạo inline như `users.e2e-spec.ts`.
  const createTokenWithPermissions = async (permissions: string[]) => {
    const roleCode = nextName('PO');
    await admin('post', '/api/roles')
      .send({ code: roleCode, name: roleCode, permissions })
      .expect(204);
    const roles = await admin('get', `/api/roles?q=${roleCode}`).expect(200);
    const [role] = roles.body as { id: string }[];
    const positions = await admin(
      'get',
      `/api/positions?departmentId=${departmentId}&limit=1`,
    ).expect(200);
    const [position] = (positions.body as Page<{ id: string }>).data;
    const username = roleCode.toLowerCase();
    await admin('post', '/api/users')
      .send({
        fullName: `Purchase ${username}`,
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
    const loginResponse = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: username, password: '123456' })
      .expect(200);
    return (loginResponse.body as { accessToken: string }).accessToken;
  };

  const createItem = async () => {
    const code = nextName('VTPO');
    await admin('post', '/api/items')
      .send({ name: `Vật tư ${code}`, code, unitId, type: 'DIRECT' })
      .expect(204);
    const items = await admin('get', `/api/items?q=${code}`).expect(200);
    return (items.body as Page<{ id: string; code: string }>).data[0];
  };

  // Dựng đơn mua qua API đúng luồng thật: ĐXMH duyệt -> báo giá gửi, duyệt -> một đơn Chờ xác nhận
  // cho mỗi NCC thắng thầu. Mỗi dòng là một vật tư riêng với một NCC báo giá.
  const createChain = async (lines: LineSpec[]): Promise<ChainFixture> => {
    const createdItems = await Promise.all(lines.map(() => createItem()));
    await admin('post', '/api/purchase-requests')
      .send({
        neededDate: '2026-12-31',
        departmentId,
        note: nextName('Đề xuất mua '),
        items: createdItems.map((item, position) => ({
          itemId: item.id,
          quantity: lines[position].quantity,
        })),
      })
      .expect(204);
    const requests = await admin(
      'get',
      `/api/purchase-requests?directKeyword=${createdItems[0].code}`,
    ).expect(200);
    const [{ id: purchaseRequestId }] = (requests.body as Page<{ id: string }>)
      .data;
    await admin(
      'post',
      `/api/purchase-requests/${purchaseRequestId}/send`,
    ).expect(204);
    await admin(
      'post',
      `/api/purchase-requests/${purchaseRequestId}/approve`,
    ).expect(204);
    const approvedRequest = await admin(
      'get',
      `/api/purchase-requests/${purchaseRequestId}`,
    ).expect(200);
    const requestLines = (
      approvedRequest.body as { items: { id: string; item: { id: string } }[] }
    ).items;

    await admin('post', '/api/purchase-quotations')
      .send({
        items: createdItems.map((item, position) => ({
          itemId: item.id,
          allocations: [
            {
              purchaseRequestItemId: requestLines.find(
                (requestLine) => requestLine.item.id === item.id,
              )!.id,
              quantity: lines[position].quantity,
            },
          ],
          suppliers: [
            {
              supplierId: supplierIds[lines[position].supplierNumber],
              unitPrice: lines[position].unitPrice,
              leadTimeDays: lines[position].leadTimeDays,
              quotationUnit: lines[position].quotationUnit,
              quotationQuantity: lines[position].quotationQuantity,
            },
          ],
        })),
      })
      .expect(204);
    const quotations = await admin(
      'get',
      `/api/purchase-quotations?q=${createdItems[0].code}`,
    ).expect(200);
    const [{ id: quotationId }] = (quotations.body as Page<{ id: string }>)
      .data;
    await admin('post', `/api/purchase-quotations/${quotationId}/send`).expect(
      204,
    );
    const comparison = await admin(
      'get',
      `/api/purchase-quotations/${quotationId}/comparison`,
    ).expect(200);
    const selectedSuppliers = (
      comparison.body as { id: string; suppliers: { id: string }[] }[]
    ).map((quotationItem) => ({
      quotationItemId: quotationItem.id,
      quotationItemSupplierId: quotationItem.suppliers[0].id,
    }));
    await admin('post', `/api/purchase-quotations/${quotationId}/approve`)
      .send({ selectedSuppliers })
      .expect(204);

    const orderPage = await admin(
      'get',
      `/api/purchase-orders?quotationId=${quotationId}`,
    ).expect(200);
    const purchaseOrders = await Promise.all(
      (orderPage.body as Page<{ id: string }>).data.map((order) =>
        readPurchaseOrder(order.id),
      ),
    );
    return { quotationId, purchaseOrders };
  };

  let liveOrder: PurchaseOrder;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    const configService = app.get(ConfigService);
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        exceptionFactory: (errors) => new UnprocessableEntityException(errors),
      }),
    );
    app.useGlobalFilters(new GlobalExceptionFilter(configService));
    await app.init();

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: '123456' })
      .expect(200);
    adminToken = (login.body as { accessToken: string }).accessToken;
    const profile = await admin('get', '/api/users/me').expect(200);
    ({ departmentId } = profile.body as { departmentId: string });
    const units = await admin('get', '/api/units').expect(200);
    unitId = (units.body as { id: string }[])[0].id;
    const suppliers = await admin('get', '/api/suppliers?limit=2').expect(200);
    supplierIds = (suppliers.body as Page<{ id: string }>).data.map(
      (supplier) => supplier.id,
    );

    const guardChain = await createChain([
      { supplierNumber: 0, quantity: 1, unitPrice: 100 },
    ]);
    [liveOrder] = guardChain.purchaseOrders;
  });

  afterAll(async () => {
    await app.close();
  });

  let readerToken: string;
  let updaterToken: string;

  beforeAll(async () => {
    readerToken = await createTokenWithPermissions(['purchasing:read']);
    updaterToken = await createTokenWithPermissions([
      'purchasing:read',
      'purchasing:update',
    ]);
  });

  it.each([
    ['get', '/api/purchase-orders'],
    ['get', `/api/purchase-orders/${unknownId}`],
    ['get', '/api/purchase-orders/overdue'],
    ['get', '/api/purchase-orders/supplier-value-summary'],
    ['patch', `/api/purchase-orders/${unknownId}`],
    ['patch', `/api/purchase-orders/${unknownId}/advance-payment`],
    ['patch', `/api/purchase-orders/${unknownId}/items/${unknownId}`],
    ['post', `/api/purchase-orders/${unknownId}/confirm`],
    ['post', `/api/purchase-orders/${unknownId}/cancel`],
    ['post', `/api/purchase-orders/${unknownId}/close`],
    ['get', `/api/purchase-orders/${unknownId}/export-pdf`],
    ['get', `/api/purchase-orders/${unknownId}/related-notes`],
  ] as const)('answers 401 to %s %s without a token', async (method, path) => {
    await request(app.getHttpServer())[method](path).expect(401);
  });

  it('answers 401 to a token that is not valid', async () => {
    await authorized('not-a-token', 'get', '/api/purchase-orders').expect(401);
  });

  it('lets a reader with purchasing:read open the list and the detail', async () => {
    await authorized(readerToken, 'get', '/api/purchase-orders').expect(200);
    await authorized(
      readerToken,
      'get',
      `/api/purchase-orders/${liveOrder.id}`,
    ).expect(200);
  });

  it.each([
    ['patch', ''],
    ['patch', '/advance-payment'],
    ['post', '/confirm'],
    ['post', '/cancel'],
    ['post', '/close'],
  ] as const)(
    'answers 403 to a reader on %s .../%s',
    async (method, suffix) => {
      await authorized(
        readerToken,
        method,
        `/api/purchase-orders/${liveOrder.id}${suffix}`,
      )
        .send({ reason: 'x', note: 'x', advancePaymentAmount: 1 })
        .expect(403);

      expect((await readPurchaseOrder(liveOrder.id)).status).toBe(
        'PENDING_CONFIRMATION',
      );
    },
  );

  it('lets purchasing:update edit but answers 403 to cancel and close, which need purchasing:approve', async () => {
    await authorized(
      updaterToken,
      'patch',
      `/api/purchase-orders/${liveOrder.id}`,
    )
      .send({ note: 'Người cập nhật sửa' })
      .expect(204);
    await authorized(
      updaterToken,
      'post',
      `/api/purchase-orders/${liveOrder.id}/cancel`,
    )
      .send({ reason: 'x' })
      .expect(403);
    await authorized(
      updaterToken,
      'post',
      `/api/purchase-orders/${liveOrder.id}/close`,
    )
      .send({ reason: 'x' })
      .expect(403);

    expect((await readPurchaseOrder(liveOrder.id)).note).toBe(
      'Người cập nhật sửa',
    );
  });

  it.each([
    ['a VAT above 100', { vatPercent: 101 }],
    ['a negative VAT', { vatPercent: -1 }],
    ['a negative other cost', { otherCost: -1 }],
    ['an unknown payment term', { paymentTerm: 'NET_999' }],
    ['an expected date that is not a date', { expectedDate: 'tomorrow' }],
    ['a note over 1000 characters', { note: 'x'.repeat(1001) }],
    ['an assignee that is not a UUID', { assignedUserId: 'not-a-uuid' }],
  ])('answers 422 to a header edit with %s', async (_label, body) => {
    await admin('patch', `/api/purchase-orders/${liveOrder.id}`)
      .send(body)
      .expect(422);
  });

  it.each([
    ['a zero quantity', { quantity: 0 }],
    ['a negative price', { unitPrice: -5 }],
    [
      'a reason over 500 characters',
      { quantityAdjustmentReason: 'x'.repeat(501) },
    ],
  ])('answers 422 to a line edit with %s', async (_label, body) => {
    await admin(
      'patch',
      `/api/purchase-orders/${liveOrder.id}/items/${liveOrder.items[0].id}`,
    )
      .send(body)
      .expect(422);
  });

  it.each([
    ['no amount', {}],
    ['a negative amount', { advancePaymentAmount: -1 }],
    ['an amount that is not a number', { advancePaymentAmount: 'lots' }],
    [
      'a note over 255 characters',
      { advancePaymentAmount: 1, advancePaymentNote: 'x'.repeat(256) },
    ],
  ])('answers 422 to an advance with %s', async (_label, body) => {
    await admin('patch', `/api/purchase-orders/${liveOrder.id}/advance-payment`)
      .send(body)
      .expect(422);
  });

  it.each(['cancel', 'close'] as const)(
    'answers 422 to %s with no reason or one over 1000 characters',
    async (action) => {
      await admin('post', `/api/purchase-orders/${liveOrder.id}/${action}`)
        .send({})
        .expect(422);
      await admin('post', `/api/purchase-orders/${liveOrder.id}/${action}`)
        .send({ reason: 'x'.repeat(1001) })
        .expect(422);
    },
  );

  it('answers 400 to an id that is not a UUID', async () => {
    await admin('get', '/api/purchase-orders/not-a-uuid').expect(400);
    await admin('post', '/api/purchase-orders/not-a-uuid/confirm').expect(400);
  });

  it('ignores fields the order does not accept instead of writing them', async () => {
    await admin('patch', `/api/purchase-orders/${liveOrder.id}`)
      .send({ note: 'Có trường lạ', status: 'ORDERED', code: 'HACK-1' })
      .expect(204);

    expect(await readPurchaseOrder(liveOrder.id)).toMatchObject({
      status: 'PENDING_CONFIRMATION',
      code: liveOrder.code,
      note: 'Có trường lạ',
    });
  });

  it('answers an empty edit with 204 and changes nothing', async () => {
    await admin('patch', `/api/purchase-orders/${liveOrder.id}`)
      .send({})
      .expect(204);

    expect((await readPurchaseOrder(liveOrder.id)).note).toBe('Có trường lạ');
  });
});
