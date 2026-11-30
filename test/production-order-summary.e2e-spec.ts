import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

const ORDER_SUMMARY_KEYS = [
  'buyerPoNo',
  'client',
  'code',
  'dueDate',
  'id',
  'note',
  'orderDate',
];

describe('Order summary inside production endpoints (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;

  const get = (path: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: '123456' })
      .expect(200);
    accessToken = (login.body as { accessToken: string }).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns no money fields in the production order list and detail', async () => {
    const list = await get('/api/production-orders?limit=1');
    const [firstProductionOrder] = (
      list.body as { data: { id: string; order: object }[] }
    ).data;
    expect(Object.keys(firstProductionOrder.order).sort()).toEqual(
      ORDER_SUMMARY_KEYS,
    );

    const detail = await get(
      `/api/production-orders/${firstProductionOrder.id}`,
    );
    expect(
      Object.keys((detail.body as { order: object }).order).sort(),
    ).toEqual(ORDER_SUMMARY_KEYS);
  });

  it('returns no money fields in the production job detail', async () => {
    const list = await get('/api/production-jobs?limit=1');
    const [firstProductionJob] = (list.body as { data: { id: string }[] }).data;

    const detail = await get(`/api/production-jobs/${firstProductionJob.id}`);
    expect(
      Object.keys((detail.body as { order: object }).order).sort(),
    ).toEqual(ORDER_SUMMARY_KEYS.filter((key) => key !== 'client'));
  });
});
