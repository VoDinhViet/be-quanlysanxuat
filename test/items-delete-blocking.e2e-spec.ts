import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { ErrorCode } from '../src/constants/error-code.constant';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

describe('Delete item blocked only by live documents (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;
  let itemId: string;
  let orderId: string;
  let orderCode: string;

  const authorized = (method: 'get' | 'post' | 'delete', path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${accessToken}`);

  const getFirstUnitId = async () => {
    const response = await authorized('get', '/api/units').expect(200);
    return (response.body as { id: string }[])[0].id;
  };

  const getFirstClientId = async () => {
    const response = await authorized('get', '/api/clients?limit=1').expect(
      200,
    );
    return (response.body as { data: { id: string }[] }).data[0].id;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
      }),
    );
    await app.init();

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: '123456' })
      .expect(200);
    accessToken = (login.body as { accessToken: string }).accessToken;

    const itemCode = `PH197-${Date.now()}`;
    await authorized('post', '/api/items')
      .send({
        name: 'Sản phẩm thử xoá',
        code: itemCode,
        unitId: await getFirstUnitId(),
        clientId: await getFirstClientId(),
      })
      .expect(204);
    const items = await authorized('get', `/api/items?q=${itemCode}`).expect(
      200,
    );
    itemId = (items.body as { data: { id: string }[] }).data[0].id;

    const order = await authorized('post', '/api/orders')
      .send({
        orderDate: '2026-11-30',
        dueDate: '2026-12-30',
        items: [{ itemId, quantity: 1, unitPrice: 1000 }],
      })
      .expect(201);
    ({ id: orderId, code: orderCode } = order.body as {
      id: string;
      code: string;
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('names the order that blocks the delete', async () => {
    const response = await authorized('delete', `/api/items/${itemId}`).expect(
      409,
    );

    expect(response.body).toMatchObject({
      errorCode: ErrorCode.E255,
      details: [{ property: 'orders', message: orderCode }],
    });
  });

  it('allows deleting the item once the order is deleted', async () => {
    await authorized('delete', `/api/orders/${orderId}`).expect(204);

    await authorized('delete', `/api/items/${itemId}`).expect(204);
  });
});
