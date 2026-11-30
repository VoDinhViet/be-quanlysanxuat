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
type CreatedOrder = { id: string; code: string };
type ValueGroup = {
  month?: string;
  status?: string;
  clientName?: string;
  salespersonName?: string;
  totalValue: number;
  orderCount: number;
};
type OrderRef = {
  id: string;
  code: string;
  clientName: string;
  status: string;
  dueDate: string | null;
  totalValue?: number;
  jobCount?: number;
  completedJobCount?: number;
};
type ErrorBody = { errorCode?: string };

describe('Order summaries and stats (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let adminFullName: string;
  let clientAName: string;
  let clientBName: string;
  let clientAId: string;
  let clientBId: string;
  let itemId: string;
  let salesUserId: string;
  const salesFullName = `Nhân viên KD ${Date.now().toString(36)}`;
  const codeSuffix = Date.now().toString(36);
  let counter = 0;
  const createdOrderIds: string[] = [];

  // Năm ngẫu nhiên rất xa: các route tổng hợp gom toàn bảng nên cần một khoảng ngày chỉ có đơn của
  // file này để assert được con số cụ thể.
  const year = 4000 + (Date.now() % 4000);
  const yearRange = { startDate: `${year}-01-01`, endDate: `${year}-12-31` };

  const asAdmin = (method: Method, path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${adminToken}`);

  const createOrder = async (body: Record<string, unknown>) => {
    const response = await asAdmin('post', '/api/orders')
      .send({
        dueDate: '2099-12-30',
        items: [{ itemId, quantity: 1, unitPrice: 1000 }],
        ...body,
      })
      .expect(201);
    const order = response.body as CreatedOrder;
    createdOrderIds.push(order.id);
    return order;
  };

  const getJson = async <TBody>(
    path: string,
    query: Record<string, string | number | boolean> = {},
  ) => (await asAdmin('get', path).query(query).expect(200)).body as TBody;

  const valueSummary = (query: Record<string, string | number | boolean>) =>
    getJson<ValueGroup[]>('/api/orders/value-summary', {
      ...yearRange,
      ...query,
    });

  const createClient = async (name: string) => {
    const groups = await request(app.getHttpServer()).get(
      '/api/client-groups?limit=1',
    );
    const [clientGroup] = (groups.body as { data: { id: string }[] }).data;
    const code = `KM${codeSuffix}${++counter}`.toUpperCase();
    await asAdmin('post', '/api/clients')
      .send({ code, name, clientGroupId: clientGroup.id })
      .expect(204);
    const clients = await asAdmin('get', `/api/clients?q=${code}`);
    return (clients.body as { data: { id: string }[] }).data[0].id;
  };

  const errorOf = (response: { body: unknown }) =>
    (response.body as ErrorBody).errorCode;

  let rejectedOrder: CreatedOrder;
  let foreignOrder: CreatedOrder;
  let overdueApprovedOrder: CreatedOrder;
  let overdueDraftOrder: CreatedOrder;
  let inProgressOrder: CreatedOrder;
  let secondInProgressOrder: CreatedOrder;
  let progressOrder: CreatedOrder;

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
    const { departmentId, fullName } = profile.body as {
      departmentId: string;
      fullName: string;
    };
    adminFullName = fullName;
    const positions = await request(app.getHttpServer()).get(
      `/api/positions?departmentId=${departmentId}&limit=1`,
    );
    const [position] = (positions.body as { data: { id: string }[] }).data;

    await asAdmin('post', '/api/users')
      .send({
        fullName: salesFullName,
        gender: 'MALE',
        departmentId,
        positionId: position.id,
        hireDate: '2026-01-01',
      })
      .expect(204);
    const salesUsers = await asAdmin('get', `/api/users?q=${salesFullName}`);
    salesUserId = (salesUsers.body as { data: { id: string }[] }).data[0].id;

    clientAName = `Khách Tóm tắt A ${codeSuffix}`;
    clientBName = `Khách Tóm tắt B ${codeSuffix}`;
    clientAId = await createClient(clientAName);
    clientBId = await createClient(clientBName);

    const units = await request(app.getHttpServer()).get('/api/units');
    const [unit] = units.body as { id: string }[];
    const itemName = `Sản phẩm tóm tắt ${codeSuffix}`;
    await asAdmin('post', '/api/items')
      .send({ name: itemName, unitId: unit.id, clientId: clientAId })
      .expect(204);
    const itemsFound = await asAdmin('get', `/api/items?q=${itemName}`);
    itemId = (itemsFound.body as { data: { id: string }[] }).data[0].id;

    // Khách A: 1.000 (nháp, admin) + 3.000 (nháp, nhân viên KD) = 4.000 / 2 đơn, tháng 3.
    await createOrder({
      clientId: clientAId,
      orderDate: `${year}-03-10`,
      items: [{ itemId, quantity: 1, unitPrice: 1000 }],
    });
    await createOrder({
      clientId: clientAId,
      orderDate: `${year}-03-20`,
      assignedUserId: salesUserId,
      items: [{ itemId, quantity: 3, unitPrice: 1000 }],
    });
    // Khách B: 10 USD x 25.000 = 250.000 VND (tháng 4), một đơn bị từ chối 700 (tháng 4).
    foreignOrder = await createOrder({
      clientId: clientBId,
      orderDate: `${year}-04-05`,
      currency: 'USD',
      exchangeRate: 25000,
      items: [{ itemId, quantity: 2, unitPrice: 5 }],
    });
    rejectedOrder = await createOrder({
      clientId: clientBId,
      orderDate: `${year}-04-10`,
      status: 'PENDING_CONFIRMATION',
      items: [{ itemId, quantity: 1, unitPrice: 700 }],
    });
    await asAdmin('post', `/api/orders/${rejectedOrder.id}/reject`)
      .send({ reason: 'thử' })
      .expect(204);

    // Đơn trễ hạn: hạn giao năm 1900 để luôn đứng đầu danh sách sắp theo hạn.
    overdueApprovedOrder = await createOrder({
      clientId: clientAId,
      orderDate: `${year}-05-01`,
      dueDate: '1900-01-02',
      status: 'PENDING_CONFIRMATION',
    });
    await asAdmin(
      'post',
      `/api/orders/${overdueApprovedOrder.id}/approve`,
    ).expect(204);
    overdueDraftOrder = await createOrder({
      clientId: clientAId,
      orderDate: `${year}-05-02`,
      dueDate: '1900-01-01',
    });
    inProgressOrder = await createOrder({
      clientId: clientBId,
      orderDate: `${year}-05-03`,
      dueDate: '1900-01-03',
      status: 'IN_PROGRESS',
    });
    // Đơn duy nhất được duyệt tới LSX: không huỷ được nữa nên để hạn giao xa, không lọt vào danh
    // sách trễ hạn của các lần chạy sau.
    progressOrder = await createOrder({
      clientId: clientBId,
      orderDate: `${year}-05-05`,
      status: 'PENDING_CONFIRMATION',
    });
    await asAdmin('post', `/api/orders/${progressOrder.id}/approve`).expect(
      204,
    );
    secondInProgressOrder = await createOrder({
      clientId: clientAId,
      orderDate: `${year}-05-04`,
      dueDate: '1900-01-04',
      status: 'IN_PROGRESS',
    });
  });

  afterAll(async () => {
    // Đơn nháp còn lại làm lệch bộ đếm của các e2e cũ (`limit: 50` lọc DRAFT) nên xoá hết; đơn đã
    // duyệt thì huỷ để không nằm lại trong danh sách trễ hạn mặc định.
    for (const orderId of createdOrderIds) {
      const detail = await asAdmin('get', `/api/orders/${orderId}`);
      const { status } = detail.body as { status?: string };
      if (status === 'PENDING_CONFIRMATION') {
        await asAdmin('post', `/api/orders/${orderId}/reject`).send({
          reason: 'dọn test',
        });
      }
      if (status === 'AWAITING_PRODUCTION' || status === 'IN_PROGRESS') {
        await asAdmin('patch', `/api/orders/${orderId}`).send({
          status: 'CANCELLED',
        });
      }
      await asAdmin('delete', `/api/orders/${orderId}`);
    }
    await app.close();
  });

  describe('access control and validation', () => {
    it.each(['value-summary', 'top-value', 'overdue', 'progress', 'stats'])(
      'rejects GET /orders/%s without a token with 401',
      async (route) => {
        await request(app.getHttpServer())
          .get(`/api/orders/${route}`)
          .expect(401);
      },
    );

    it.each([
      ['an unknown groupBy', 'value-summary', { groupBy: 'week' }],
      ['an unknown metric', 'value-summary', { metric: 'avg' }],
      ['a limit of 0', 'value-summary', { limit: 0 }],
      ['a limit above 50', 'top-value', { limit: 51 }],
      ['a non-integer limit', 'top-value', { limit: 1.5 }],
      [
        'a startDate that is not YYYY-MM-DD',
        'top-value',
        { startDate: '1/2/2026' },
      ],
      ['a negative minTotal', 'top-value', { minTotal: -1 }],
      ['an unknown status', 'top-value', { status: 'DONE' }],
      ['an unknown status in the list', 'overdue', { statuses: 'DRAFT,DONE' }],
      ['dueWithinDays above 30', 'overdue', { dueWithinDays: 31 }],
      ['a negative dueWithinDays', 'overdue', { dueWithinDays: -1 }],
      ['an orderCode with a quote', 'progress', { orderCode: "SO'1" }],
      [
        'an orderCode over 40 characters',
        'progress',
        { orderCode: 'S'.repeat(41) },
      ],
      ['an unknown status', 'progress', { status: 'DONE' }],
    ])('rejects %s on /orders/%s with 422', async (_label, route, query) => {
      await asAdmin('get', `/api/orders/${route}`).query(query).expect(422);
    });

    it.each([
      ['a day that does not exist', { startDate: '2026-02-30' }],
      [
        'an end before the start',
        { startDate: '2026-05-02', endDate: '2026-05-01' },
      ],
    ])('rejects %s with 422 V000', async (_label, query) => {
      const response = await asAdmin('get', '/api/orders/value-summary')
        .query(query)
        .expect(422);

      expect(errorOf(response)).toBe(ErrorCode.V000);
    });
  });

  describe('value-summary', () => {
    it('groups by month by default, oldest month first, and skips rejected orders', async () => {
      const months = await valueSummary({});

      expect(months).toEqual([
        { month: `${year}-03-01`, totalValue: 4000, orderCount: 2 },
        { month: `${year}-04-01`, totalValue: 250000, orderCount: 1 },
        // Tháng 5: năm đơn, mỗi đơn một dòng 1.000.
        { month: `${year}-05-01`, totalValue: 5000, orderCount: 5 },
      ]);
    });

    it('converts a foreign currency order to VND', async () => {
      const [, april] = await valueSummary({});

      expect(april.totalValue).toBe(250000);
    });

    it('includes rejected orders when asked to', async () => {
      const [, april] = await valueSummary({ excludeRejected: false });

      expect(april).toMatchObject({ totalValue: 250700, orderCount: 2 });
    });

    it('groups by status keeping REJECTED by default', async () => {
      const statuses = await valueSummary({ groupBy: 'status' });

      const countByStatus: Record<string, number> = {};
      for (const group of statuses) {
        countByStatus[group.status ?? ''] = group.orderCount;
      }
      expect(countByStatus).toEqual({
        DRAFT: 4,
        REJECTED: 1,
        AWAITING_PRODUCTION: 2,
        IN_PROGRESS: 2,
      });
    });

    it('ranks the status groups by value, or by count with metric=count', async () => {
      const byValue = await valueSummary({ groupBy: 'status' });
      const byCount = await valueSummary({
        groupBy: 'status',
        metric: 'count',
      });

      expect(byValue.map((group) => group.totalValue)).toEqual(
        [...byValue.map((group) => group.totalValue)].sort((a, b) => b - a),
      );
      expect(byCount.map((group) => group.orderCount)).toEqual(
        [...byCount.map((group) => group.orderCount)].sort((a, b) => b - a),
      );
      expect(byCount[0].status).toBe('DRAFT');
    });

    it('filters to one status and then does not drop REJECTED', async () => {
      const rejected = await valueSummary({
        groupBy: 'status',
        status: 'REJECTED',
      });

      expect(rejected).toEqual([
        { status: 'REJECTED', totalValue: 700, orderCount: 1 },
      ]);
    });

    it('groups by client with the largest value first', async () => {
      const clientValueGroups = await valueSummary({ groupBy: 'client' });

      expect(clientValueGroups).toEqual([
        { clientName: clientBName, totalValue: 252000, orderCount: 3 },
        { clientName: clientAName, totalValue: 7000, orderCount: 5 },
      ]);
    });

    it('ranks clients by order count with metric=count', async () => {
      const clientValueGroups = await valueSummary({
        groupBy: 'client',
        metric: 'count',
      });

      expect(clientValueGroups.map((group) => group.clientName)).toEqual([
        clientAName,
        clientBName,
      ]);
    });

    it('keeps only the top N clients with limit', async () => {
      const clientValueGroups = await valueSummary({
        groupBy: 'client',
        limit: 1,
      });

      expect(clientValueGroups.map((group) => group.clientName)).toEqual([
        clientBName,
      ]);
    });

    it('filters clients on their period total with minTotal (>=) and maxTotal (<)', async () => {
      const atLeast = await valueSummary({
        groupBy: 'client',
        minTotal: 252000,
      });
      const below = await valueSummary({ groupBy: 'client', maxTotal: 252000 });
      const betweenOnCount = await valueSummary({
        groupBy: 'client',
        metric: 'count',
        minTotal: 10000,
      });

      expect(atLeast.map((group) => group.clientName)).toEqual([clientBName]);
      expect(below.map((group) => group.clientName)).toEqual([clientAName]);
      expect(betweenOnCount.map((group) => group.clientName)).toEqual([
        clientBName,
      ]);
    });

    it('groups by salesperson and leaves out the other names', async () => {
      const salespeople = await valueSummary({ groupBy: 'salesperson' });

      expect(salespeople).toEqual(
        expect.arrayContaining([
          { salespersonName: salesFullName, totalValue: 3000, orderCount: 1 },
          { salespersonName: adminFullName, totalValue: 256000, orderCount: 7 },
        ]),
      );
      expect(salespeople).toHaveLength(2);
    });

    it('limits the salesperson ranking', async () => {
      const salespeople = await valueSummary({
        groupBy: 'salesperson',
        limit: 1,
      });

      expect(salespeople).toEqual([
        { salespersonName: adminFullName, totalValue: 256000, orderCount: 7 },
      ]);
    });

    it('counts the end day of the range', async () => {
      const march = await valueSummary({
        startDate: `${year}-03-20`,
        endDate: `${year}-03-20`,
      });

      expect(march).toEqual([
        { month: `${year}-03-01`, totalValue: 3000, orderCount: 1 },
      ]);
    });

    it('returns an empty list for a range with no orders', async () => {
      expect(
        await getJson<ValueGroup[]>('/api/orders/value-summary', {
          startDate: '0100-01-01',
          endDate: '0100-12-31',
        }),
      ).toEqual([]);
    });

    it('leaves a deleted order out', async () => {
      const doomed = await createOrder({
        clientId: clientAId,
        orderDate: `${year}-03-25`,
      });
      await asAdmin('delete', `/api/orders/${doomed.id}`).expect(204);

      const [march] = await valueSummary({});

      expect(march).toMatchObject({ orderCount: 2 });
    });
  });

  describe('top-value', () => {
    it('lists the largest orders first with the client, status, due date and VND value', async () => {
      const topOrders = await getJson<OrderRef[]>('/api/orders/top-value', {
        ...yearRange,
        limit: 3,
      });

      expect(topOrders).toHaveLength(3);
      expect(topOrders[0]).toMatchObject({
        id: foreignOrder.id,
        code: foreignOrder.code,
        clientName: clientBName,
        status: 'DRAFT',
        dueDate: '2099-12-30',
        totalValue: 250000,
      });
      expect(topOrders[1].totalValue).toBe(3000);
      expect(topOrders[2].totalValue).toBe(1000);
    });

    it('breaks equal values by order code', async () => {
      const topOrders = await getJson<OrderRef[]>('/api/orders/top-value', {
        ...yearRange,
        minTotal: 1000,
        maxTotal: 1001,
        limit: 50,
      });

      const codes = topOrders.map((order) => order.code);
      expect(codes).toHaveLength(6);
      expect(codes).toEqual([...codes].sort());
    });

    it('drops rejected orders unless a status is filtered', async () => {
      const byDefault = await getJson<OrderRef[]>('/api/orders/top-value', {
        ...yearRange,
        limit: 50,
      });
      const rejectedOnly = await getJson<OrderRef[]>('/api/orders/top-value', {
        ...yearRange,
        status: 'REJECTED',
      });

      expect(byDefault.map((order) => order.id)).not.toContain(
        rejectedOrder.id,
      );
      expect(rejectedOnly.map((order) => order.id)).toEqual([rejectedOrder.id]);
    });

    it('keeps rejected orders when excludeRejected=false', async () => {
      const topOrders = await getJson<OrderRef[]>('/api/orders/top-value', {
        ...yearRange,
        excludeRejected: false,
        limit: 50,
      });

      expect(topOrders.map((order) => order.id)).toContain(rejectedOrder.id);
    });

    it('bounds the VND value with minTotal (>=) and maxTotal (<)', async () => {
      const topOrders = await getJson<OrderRef[]>('/api/orders/top-value', {
        ...yearRange,
        minTotal: 3000,
        maxTotal: 250000,
      });

      expect(topOrders.map((order) => order.totalValue)).toEqual([3000]);
    });
  });

  describe('overdue', () => {
    it('lists approved and in-progress orders past their due date, oldest due date first', async () => {
      const overdueOrders = await getJson<OrderRef[]>('/api/orders/overdue', {
        limit: 50,
      });

      const mine = overdueOrders.filter((order) =>
        [
          overdueApprovedOrder.id,
          inProgressOrder.id,
          secondInProgressOrder.id,
          overdueDraftOrder.id,
        ].includes(order.id),
      );
      expect(mine.map((order) => order.id)).toEqual([
        overdueApprovedOrder.id,
        inProgressOrder.id,
        secondInProgressOrder.id,
      ]);
      expect(mine[0]).toMatchObject({
        code: overdueApprovedOrder.code,
        clientName: clientAName,
        status: 'AWAITING_PRODUCTION',
        dueDate: '1900-01-02',
      });
    });

    it('takes the statuses the caller sends instead of the default two', async () => {
      const draftOrders = await getJson<OrderRef[]>('/api/orders/overdue', {
        statuses: 'DRAFT',
        limit: 50,
      });

      expect(
        draftOrders.find((order) => order.id === overdueDraftOrder.id),
      ).toMatchObject({ status: 'DRAFT', dueDate: '1900-01-01' });
      expect(draftOrders.map((order) => order.id)).not.toContain(
        overdueApprovedOrder.id,
      );
    });

    it('caps the result at limit and keeps the oldest due dates', async () => {
      const overdueOrders = await getJson<OrderRef[]>('/api/orders/overdue', {
        limit: 2,
      });

      expect(overdueOrders).toHaveLength(2);
      const dueDates = overdueOrders.map((order) => order.dueDate);
      expect(dueDates).toEqual([...dueDates].sort());
    });

    it('does not list a deleted order', async () => {
      const doomed = await createOrder({
        clientId: clientAId,
        orderDate: `${year}-06-01`,
        dueDate: '1899-12-31',
      });
      await asAdmin('delete', `/api/orders/${doomed.id}`).expect(204);

      const draftOrders = await getJson<OrderRef[]>('/api/orders/overdue', {
        statuses: 'DRAFT',
        limit: 50,
      });

      expect(draftOrders.map((order) => order.id)).not.toContain(doomed.id);
    });

    it('adds the orders due within the next N days', async () => {
      const dueSoon = await createOrder({
        clientId: clientAId,
        orderDate: `${year}-06-02`,
        dueDate: new Date(Date.now() + 5 * 86_400_000)
          .toISOString()
          .slice(0, 10),
        status: 'PENDING_CONFIRMATION',
      });
      await asAdmin('post', `/api/orders/${dueSoon.id}/reject`)
        .send({ reason: 'thử' })
        .expect(204);
      // Khoá thêm bằng `statuses` riêng để danh sách đủ nhỏ, không bị cắt ở `limit`.
      const query = { statuses: 'REJECTED', limit: 50 };

      const today = await getJson<OrderRef[]>('/api/orders/overdue', query);
      const withinTenDays = await getJson<OrderRef[]>('/api/orders/overdue', {
        ...query,
        dueWithinDays: 10,
      });

      expect(today.map((order) => order.id)).not.toContain(dueSoon.id);
      expect(withinTenDays.map((order) => order.id)).toContain(dueSoon.id);
    });
  });

  describe('progress', () => {
    it('shows an order by its code whatever the status, with no jobs before the production order is approved', async () => {
      const [progress] = await getJson<OrderRef[]>('/api/orders/progress', {
        orderCode: overdueDraftOrder.code,
      });

      expect(progress).toMatchObject({
        id: overdueDraftOrder.id,
        code: overdueDraftOrder.code,
        clientName: clientAName,
        status: 'DRAFT',
        dueDate: '1900-01-01',
        jobCount: 0,
        completedJobCount: 0,
      });
    });

    it('counts the jobs of the production order once it is approved', async () => {
      const productionOrders = await asAdmin(
        'get',
        `/api/production-orders?clientId=${clientBId}&limit=100`,
      ).expect(200);
      const [productionOrder] = (
        productionOrders.body as {
          data: { id: string; order: { id: string } }[];
        }
      ).data.filter(
        (productionOrder) => productionOrder.order.id === progressOrder.id,
      );
      await asAdmin(
        'post',
        `/api/production-orders/${productionOrder.id}/approve`,
      ).expect(200);

      const [progress] = await getJson<OrderRef[]>('/api/orders/progress', {
        orderCode: progressOrder.code,
      });

      expect(progress).toMatchObject({
        status: 'IN_PROGRESS',
        jobCount: 1,
        completedJobCount: 0,
      });
    });

    it('returns an empty list for an unknown order code', async () => {
      expect(
        await getJson<OrderRef[]>('/api/orders/progress', {
          orderCode: `KHONGCO${codeSuffix}`,
        }),
      ).toEqual([]);
    });

    it('lists only orders in production by default', async () => {
      const progresses = await getJson<OrderRef[]>('/api/orders/progress', {
        limit: 50,
      });

      expect(progresses.map((progress) => progress.id)).toContain(
        inProgressOrder.id,
      );
      expect(
        progresses.every((progress) =>
          ['AWAITING_PRODUCTION', 'IN_PROGRESS'].includes(progress.status),
        ),
      ).toBe(true);
    });

    it('filters on a single status', async () => {
      const draftProgresses = await getJson<OrderRef[]>(
        '/api/orders/progress',
        {
          status: 'DRAFT',
          limit: 50,
        },
      );

      expect(draftProgresses.length).toBeGreaterThan(0);
      expect(
        draftProgresses.every((progress) => progress.status === 'DRAFT'),
      ).toBe(true);
    });
  });

  describe('stats', () => {
    it('returns every dashboard figure as a number (trends may be null)', async () => {
      const stats =
        await getJson<Record<string, number | null>>('/api/orders/stats');

      expect(Object.keys(stats).sort()).toEqual(
        [
          'completed',
          'completedPercentOfTotal',
          'completedValue',
          'completedValuePercentOfTotal',
          'expired',
          'expiredTrendCount',
          'inProgress',
          'inProgressPercentOfTotal',
          'totalOrders',
          'totalOrdersTrendPercent',
          'totalValue',
          'totalValueTrendPercent',
        ].sort(),
      );
      for (const [key, value] of Object.entries(stats)) {
        if (key.endsWith('TrendPercent')) {
          expect(value === null || typeof value === 'number').toBe(true);
        } else {
          expect(typeof value).toBe('number');
        }
      }
    });

    it('keeps the percentages between 0 and 100 and the parts within the total', async () => {
      const stats = await getJson<Record<string, number>>('/api/orders/stats');

      for (const key of [
        'completedPercentOfTotal',
        'inProgressPercentOfTotal',
        'completedValuePercentOfTotal',
      ]) {
        expect(stats[key]).toBeGreaterThanOrEqual(0);
        expect(stats[key]).toBeLessThanOrEqual(100);
      }
      expect(stats.completed + stats.inProgress).toBeLessThanOrEqual(
        stats.totalOrders,
      );
      expect(stats.completedValue).toBeLessThanOrEqual(stats.totalValue);
    });
  });
});
