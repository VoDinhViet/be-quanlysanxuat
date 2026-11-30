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

type ItemSummary = { id: string; code: string };
type Page<TRecord> = { data: TRecord[] };
type BlockedBody = {
  errorCode: string;
  details: { property: string; code: string; message: string }[];
};

describe('Delete item: documents and BOM that use it (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let unitId: string;
  let clientId: string;
  const tag = `ID${Date.now().toString(36).toUpperCase()}`;
  let counter = 0;

  const asAdmin = (method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${adminToken}`);

  const nextCode = (label: string) => `${tag}-${label}${++counter}`;

  const findByCode = async (code: string) => {
    const page = await asAdmin('get', `/api/items?q=${code}&limit=50`).expect(
      200,
    );
    return (page.body as Page<ItemSummary>).data.find(
      (item) => item.code === code,
    )!;
  };

  const createItem = async (
    body: Record<string, unknown> & { code: string },
  ) => {
    await asAdmin('post', '/api/items').send(body).expect(204);
    return findByCode(body.code);
  };

  const createFinishedGood = () =>
    createItem({
      code: nextCode('FG'),
      name: 'Thành phẩm thử xoá',
      unitId,
      clientId,
    });

  const createOrder = async (itemId: string, status?: string) => {
    const response = await asAdmin('post', '/api/orders')
      .send({
        orderDate: '2026-11-30',
        dueDate: '2026-12-30',
        status,
        items: [{ itemId, quantity: 1, unitPrice: 1000 }],
      })
      .expect(201);
    return response.body as { id: string; code: string };
  };

  const deleteBlocked = async (itemId: string) =>
    (await asAdmin('delete', `/api/items/${itemId}`).expect(409))
      .body as BlockedBody;

  const detailMessage = (body: BlockedBody, property: string) =>
    body.details.find((detail) => detail.property === property)?.message;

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

    const units = await asAdmin('get', '/api/units').expect(200);
    unitId = (units.body as { id: string }[])[0].id;
    const clients = await asAdmin('get', '/api/clients?limit=1').expect(200);
    clientId = (clients.body as Page<{ id: string }>).data[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('orders', () => {
    it('keeps blocking while the order is only cancelled, not deleted', async () => {
      const item = await createFinishedGood();
      const order = await createOrder(item.id);
      await asAdmin('patch', `/api/orders/${order.id}`)
        .send({ status: 'CANCELLED' })
        .expect(204);

      const body = await deleteBlocked(item.id);

      expect(body.errorCode).toBe(ErrorCode.E255);
      expect(detailMessage(body, 'orders')).toBe(order.code);
    });

    it('lists at most five order codes in the error, for an item on six orders', async () => {
      const item = await createFinishedGood();
      const orderCodes: string[] = [];
      for (let index = 0; index < 6; index += 1) {
        orderCodes.push((await createOrder(item.id)).code);
      }

      const body = await deleteBlocked(item.id);

      const listed = detailMessage(body, 'orders')!.split(', ');
      expect(listed).toHaveLength(5);
      expect(new Set(listed).size).toBe(5);
      expect(listed.every((code) => orderCodes.includes(code))).toBe(true);
    });

    it('names an order only once when the item sits on several of its lines', async () => {
      const item = await createFinishedGood();
      const response = await asAdmin('post', '/api/orders')
        .send({
          orderDate: '2026-11-30',
          dueDate: '2026-12-30',
          items: [
            { itemId: item.id, quantity: 1, unitPrice: 1000 },
            { itemId: item.id, quantity: 2, unitPrice: 1000 },
          ],
        })
        .expect(201);
      const order = response.body as { code: string };

      const body = await deleteBlocked(item.id);

      expect(detailMessage(body, 'orders')).toBe(order.code);
    });

    it('leaves the item and its detail intact after a refused delete', async () => {
      const item = await createFinishedGood();
      await createOrder(item.id);

      await deleteBlocked(item.id);

      await asAdmin('get', `/api/items/${item.id}`).expect(200);
    });
  });

  describe('production orders and jobs', () => {
    let item: ItemSummary;
    let order: { id: string; code: string };

    beforeAll(async () => {
      item = await createFinishedGood();
      order = await createOrder(item.id, 'PENDING_CONFIRMATION');
      await asAdmin('post', `/api/orders/${order.id}/approve`).expect(204);
    });

    it('names the production order next to the order once the order is approved', async () => {
      const body = await deleteBlocked(item.id);

      expect(detailMessage(body, 'orders')).toBe(order.code);
      expect(detailMessage(body, 'productionOrders')).toMatch(/\S/);
      expect(detailMessage(body, 'productionJobs')).toBeUndefined();
    });

    it('names the production job as well once the production order is approved', async () => {
      const productionOrders = await asAdmin(
        'get',
        `/api/production-orders?q=${order.code}`,
      ).expect(200);
      const [productionOrder] = (
        productionOrders.body as Page<{ id: string; order: { code: string } }>
      ).data.filter(
        (productionOrder) => productionOrder.order.code === order.code,
      );
      await asAdmin(
        'post',
        `/api/production-orders/${productionOrder.id}/approve`,
      ).expect(200);

      const body = await deleteBlocked(item.id);

      expect(detailMessage(body, 'productionOrders')).toMatch(/\S/);
      expect(detailMessage(body, 'productionJobs')).toMatch(/\S/);
    });
  });

  describe('BOM', () => {
    it('does not block deleting a material that another BOM uses, and the BOM keeps the node', async () => {
      const finishedGood = await createFinishedGood();
      const material = await createItem({
        code: nextCode('VT'),
        name: 'Vật tư trong BOM',
        type: 'DIRECT',
        unitId,
      });
      await asAdmin('post', `/api/items/${finishedGood.id}/bom/items`)
        .send({ type: 'DIRECT', itemId: material.id, quantity: 2 })
        .expect(204);

      await asAdmin('delete', `/api/items/${material.id}`).expect(204);

      const tree = await asAdmin(
        'get',
        `/api/items/${finishedGood.id}/bom`,
      ).expect(200);
      expect(
        (tree.body as { itemId: string | null }[]).map((node) => node.itemId),
      ).toEqual([material.id]);
    });

    it('does not block deleting a finished good that has its own BOM', async () => {
      const finishedGood = await createFinishedGood();
      await asAdmin('post', `/api/items/${finishedGood.id}/bom/items`)
        .send({ type: 'COMPONENT', code: 'KHUNG', name: 'Khung', quantity: 1 })
        .expect(204);

      await asAdmin('delete', `/api/items/${finishedGood.id}`).expect(204);
    });
  });
});
