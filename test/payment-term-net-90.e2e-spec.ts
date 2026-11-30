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

type PaymentTermHolder = {
  id: string;
  status: string;
  paymentTerm: string | null;
};

describe('Payment term NET_90 (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;
  let draftOrder: PaymentTermHolder;
  let pendingPurchaseOrder: PaymentTermHolder;

  const authorized = (method: 'get' | 'patch', path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${accessToken}`);

  const findByStatus = async (path: string, status: string) => {
    const response = await authorized('get', `${path}?limit=50`).expect(200);
    const holder = (response.body as { data: PaymentTermHolder[] }).data.find(
      (candidate) => candidate.status === status,
    );
    expect(holder).toBeDefined();
    return holder!;
  };

  const readPaymentTerm = async (path: string) => {
    const response = await authorized('get', path).expect(200);
    return (response.body as PaymentTermHolder).paymentTerm;
  };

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

    draftOrder = await findByStatus('/api/orders', 'DRAFT');
    pendingPurchaseOrder = await findByStatus(
      '/api/purchase-orders',
      'PENDING_CONFIRMATION',
    );
  });

  afterAll(async () => {
    await authorized('patch', `/api/orders/${draftOrder.id}`).send({
      paymentTerm: draftOrder.paymentTerm,
    });
    await authorized(
      'patch',
      `/api/purchase-orders/${pendingPurchaseOrder.id}`,
    ).send({ paymentTerm: pendingPurchaseOrder.paymentTerm });
    await app.close();
  });

  it('saves NET_90 on an order', async () => {
    await authorized('patch', `/api/orders/${draftOrder.id}`)
      .send({ paymentTerm: 'NET_90' })
      .expect(204);

    expect(await readPaymentTerm(`/api/orders/${draftOrder.id}`)).toBe(
      'NET_90',
    );
  });

  it('saves NET_90 on a purchase order waiting for confirmation', async () => {
    await authorized('patch', `/api/purchase-orders/${pendingPurchaseOrder.id}`)
      .send({ paymentTerm: 'NET_90' })
      .expect(204);

    expect(
      await readPaymentTerm(`/api/purchase-orders/${pendingPurchaseOrder.id}`),
    ).toBe('NET_90');
  });
});
