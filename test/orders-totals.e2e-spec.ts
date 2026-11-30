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
type OrderTotals = {
  id: string;
  status: string;
  currency: string;
  exchangeRate: number;
  discountType: string;
  discountValue: number;
  discountAmount: number;
  subtotal: number;
  vatPercent: number;
  vatAmount: number;
  shippingFee: number;
  total: number;
  totalVnd: number;
  expired: boolean;
};
type OrderLine = {
  quantity: number;
  unitPrice: number;
  discountPercent: number;
  lineTotal: number;
  status: string;
};
type ErrorBody = { errorCode?: string };

describe('Order totals and money rules (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let clientId: string;
  let itemId: string;
  const codeSuffix = Date.now().toString(36);
  let counter = 0;
  const createdOrderIds: string[] = [];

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
        ...body,
      })
      .expect(201);
    const order = response.body as OrderTotals;
    createdOrderIds.push(order.id);
    return order;
  };

  /** Đơn một dòng 1.000 x 3 = 3.000 để các phép tính chiết khấu/VAT dễ kiểm. */
  const createThousandOrder = (body: Record<string, unknown> = {}) =>
    createOrder({
      items: [{ itemId, quantity: 3, unitPrice: 1000 }],
      ...body,
    });

  const getOrder = async (orderId: string) =>
    (await asAdmin('get', `/api/orders/${orderId}`).expect(200))
      .body as OrderTotals;

  const getLines = async (orderId: string) =>
    (await asAdmin('get', `/api/orders/${orderId}/items`).expect(200))
      .body as OrderLine[];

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

    const groups = await request(app.getHttpServer()).get(
      '/api/client-groups?limit=1',
    );
    const [clientGroup] = (groups.body as { data: { id: string }[] }).data;
    const clientCode = `KT${codeSuffix}${++counter}`.toUpperCase();
    await asAdmin('post', '/api/clients')
      .send({
        code: clientCode,
        name: `Khách tổng tiền ${clientCode}`,
        clientGroupId: clientGroup.id,
      })
      .expect(204);
    const clients = await asAdmin('get', `/api/clients?q=${clientCode}`);
    clientId = (clients.body as { data: { id: string }[] }).data[0].id;

    const units = await request(app.getHttpServer()).get('/api/units');
    const [unit] = units.body as { id: string }[];
    const itemName = `Sản phẩm tổng tiền ${codeSuffix}`;
    await asAdmin('post', '/api/items')
      .send({ name: itemName, unitId: unit.id, clientId })
      .expect(204);
    const itemsFound = await asAdmin('get', `/api/items?q=${itemName}`);
    itemId = (itemsFound.body as { data: { id: string }[] }).data[0].id;
  });

  afterAll(async () => {
    // Đơn nháp còn lại làm lệch bộ đếm của các e2e cũ (`limit: 50` lọc DRAFT) nên xoá hết.
    for (const orderId of createdOrderIds) {
      await asAdmin('delete', `/api/orders/${orderId}`);
    }
    await app.close();
  });

  describe('defaults', () => {
    it('starts at zero money, VND, rate 1 and a percent discount when only the dates are sent', async () => {
      const order = await createOrder();

      expect(order).toMatchObject({
        currency: 'VND',
        exchangeRate: 1,
        discountType: 'PERCENT',
        discountValue: 0,
        discountAmount: 0,
        subtotal: 0,
        vatPercent: 0,
        vatAmount: 0,
        shippingFee: 0,
        total: 0,
        totalVnd: 0,
      });
    });

    it('equals subtotal and total when there is no discount, VAT or shipping', async () => {
      const order = await createThousandOrder();

      expect(order).toMatchObject({ subtotal: 3000, total: 3000 });
    });
  });

  describe('line total', () => {
    it('is quantity x unit price x (1 - line discount %)', async () => {
      const order = await createOrder({
        items: [
          { itemId, quantity: 2, unitPrice: 500, sortOrder: 0 },
          {
            itemId,
            quantity: 4,
            unitPrice: 250,
            discountPercent: 20,
            sortOrder: 1,
          },
          { itemId, quantity: 7, sortOrder: 2 },
        ],
      });

      const lines = await getLines(order.id);

      expect(lines.map((line) => line.lineTotal)).toEqual([1000, 800, 0]);
      expect(lines.map((line) => line.discountPercent)).toEqual([0, 20, 0]);
      expect(lines[2].unitPrice).toBe(0);
      expect(order.subtotal).toBe(1800);
    });

    it('keeps a cancelled line in the list but out of the subtotal', async () => {
      const order = await createOrder({
        items: [
          { itemId, quantity: 1, unitPrice: 100, sortOrder: 0 },
          {
            itemId,
            quantity: 1,
            unitPrice: 900,
            sortOrder: 1,
            status: 'CANCELLED',
          },
        ],
      });

      const lines = await getLines(order.id);

      expect(lines).toHaveLength(2);
      expect(lines[1]).toMatchObject({ status: 'CANCELLED', lineTotal: 900 });
      expect(order.subtotal).toBe(100);
      expect(order.total).toBe(100);
    });

    it('rounds the subtotal to 2 decimals while the lines keep 4', async () => {
      const order = await createOrder({
        items: [{ itemId, quantity: 1, unitPrice: 0.3333 }],
      });

      expect((await getLines(order.id))[0].lineTotal).toBe(0.3333);
      expect(order.subtotal).toBe(0.33);
    });
  });

  describe('order discount, VAT and shipping', () => {
    it('takes a percent discount off the subtotal', async () => {
      const order = await createThousandOrder({
        discountType: 'PERCENT',
        discountValue: 10,
      });

      expect(order).toMatchObject({ discountAmount: 300, total: 2700 });
    });

    it('takes a fixed amount discount off the subtotal', async () => {
      const order = await createThousandOrder({
        discountType: 'AMOUNT',
        discountValue: 450,
      });

      expect(order).toMatchObject({ discountAmount: 450, total: 2550 });
    });

    it('rounds a percent discount to 2 decimals', async () => {
      const order = await createOrder({
        items: [{ itemId, quantity: 1, unitPrice: 333.33 }],
        discountType: 'PERCENT',
        discountValue: 10,
      });

      expect(order.discountAmount).toBe(33.33);
      expect(order.total).toBe(300);
    });

    it('charges VAT on the subtotal after the discount', async () => {
      const order = await createThousandOrder({
        discountType: 'PERCENT',
        discountValue: 10,
        vatPercent: 8,
      });

      expect(order).toMatchObject({
        subtotal: 3000,
        discountAmount: 300,
        vatAmount: 216,
        total: 2916,
      });
    });

    it('adds shipping after VAT without taxing it', async () => {
      const order = await createThousandOrder({
        vatPercent: 10,
        shippingFee: 50,
      });

      expect(order).toMatchObject({ vatAmount: 300, total: 3350 });
    });

    it('recalculates the money columns when only discount, VAT or shipping change', async () => {
      const order = await createThousandOrder();

      await asAdmin('patch', `/api/orders/${order.id}`)
        .send({
          discountType: 'AMOUNT',
          discountValue: 500,
          vatPercent: 10,
          shippingFee: 100,
        })
        .expect(204);

      expect(await getOrder(order.id)).toMatchObject({
        subtotal: 3000,
        discountAmount: 500,
        vatAmount: 250,
        total: 2850,
      });
    });

    it('ignores money columns the client tries to send', async () => {
      const order = await createThousandOrder({
        total: 1,
        subtotal: 1,
        discountAmount: 1,
        vatAmount: 1,
      });

      expect(order).toMatchObject({
        subtotal: 3000,
        total: 3000,
        discountAmount: 0,
        vatAmount: 0,
      });
    });
  });

  describe('discount larger than the subtotal (E327)', () => {
    it.each([
      [
        'a percent above 100',
        { discountType: 'PERCENT', discountValue: 100.01 },
      ],
      [
        'an amount above the subtotal',
        { discountType: 'AMOUNT', discountValue: 3000.01 },
      ],
    ])('rejects %s on create with 422 E327', async (_label, discount) => {
      const buyerPoNo = `PO327${codeSuffix}${++counter}`;

      const response = await asAdmin('post', '/api/orders')
        .send({
          orderDate: '2026-11-30',
          dueDate: '2026-12-30',
          clientId,
          buyerPoNo,
          items: [{ itemId, quantity: 3, unitPrice: 1000 }],
          ...discount,
        })
        .expect(422);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E327);
      const listed = await asAdmin('get', `/api/orders?q=${buyerPoNo}`);
      expect(
        (listed.body as { pagination: { totalRecords: number } }).pagination
          .totalRecords,
      ).toBe(0);
    });

    it.each([
      [
        'a full percent discount',
        { discountType: 'PERCENT', discountValue: 100 },
      ],
      [
        'an amount equal to the subtotal',
        { discountType: 'AMOUNT', discountValue: 3000 },
      ],
    ])('accepts %s and leaves a zero total', async (_label, discount) => {
      const order = await createThousandOrder(discount);

      expect(order).toMatchObject({ discountAmount: 3000, total: 0 });
    });

    it('rolls the whole update back, lines included, when the new discount is too big', async () => {
      const order = await createThousandOrder();

      const response = await asAdmin('patch', `/api/orders/${order.id}`)
        .send({
          discountType: 'AMOUNT',
          discountValue: 500,
          items: [{ itemId, quantity: 1, unitPrice: 100 }],
        })
        .expect(422);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E327);
      expect(await getOrder(order.id)).toMatchObject({
        discountType: 'PERCENT',
        discountValue: 0,
        subtotal: 3000,
      });
      expect(await getLines(order.id)).toMatchObject([
        { quantity: 3, unitPrice: 1000 },
      ]);
    });

    it('rejects lowering the lines below an existing fixed discount', async () => {
      const order = await createThousandOrder({
        discountType: 'AMOUNT',
        discountValue: 2000,
      });

      const response = await asAdmin('patch', `/api/orders/${order.id}`)
        .send({ items: [{ itemId, quantity: 1, unitPrice: 1000 }] })
        .expect(422);

      expect((response.body as ErrorBody).errorCode).toBe(ErrorCode.E327);
      expect((await getOrder(order.id)).subtotal).toBe(3000);
    });

    it('still cancels an order whose discount no longer fits the subtotal', async () => {
      const order = await createThousandOrder({
        discountType: 'AMOUNT',
        discountValue: 2000,
      });

      await asAdmin('patch', `/api/orders/${order.id}`)
        .send({
          status: 'CANCELLED',
          items: [{ itemId, quantity: 1, unitPrice: 100 }],
        })
        .expect(204);

      expect(await getOrder(order.id)).toMatchObject({
        status: 'CANCELLED',
        subtotal: 100,
        discountAmount: 2000,
      });
    });
  });

  describe('currency and exchange rate', () => {
    it('forces the rate of a VND order to 1 even when another is sent', async () => {
      const order = await createThousandOrder({
        currency: 'VND',
        exchangeRate: 25000,
      });

      expect(order).toMatchObject({ currency: 'VND', exchangeRate: 1 });
      expect(order.totalVnd).toBe(3000);
    });

    it('keeps the rate of a foreign currency order and converts the total to VND', async () => {
      const order = await createThousandOrder({
        currency: 'USD',
        exchangeRate: 25000.5,
        vatPercent: 10,
      });

      expect(order).toMatchObject({
        currency: 'USD',
        exchangeRate: 25000.5,
        total: 3300,
        totalVnd: 82501650,
      });
    });

    it('forces the rate back to 1 when an order is switched to VND', async () => {
      const order = await createThousandOrder({
        currency: 'USD',
        exchangeRate: 25000,
      });

      await asAdmin('patch', `/api/orders/${order.id}`)
        .send({ currency: 'VND' })
        .expect(204);

      expect(await getOrder(order.id)).toMatchObject({
        currency: 'VND',
        exchangeRate: 1,
        totalVnd: 3000,
      });
    });

    it('ignores a rate sent for an order that stays in VND', async () => {
      const order = await createThousandOrder();

      await asAdmin('patch', `/api/orders/${order.id}`)
        .send({ exchangeRate: 9 })
        .expect(204);

      expect((await getOrder(order.id)).exchangeRate).toBe(1);
    });

    it('updates the rate of a foreign currency order', async () => {
      const order = await createThousandOrder({
        currency: 'USD',
        exchangeRate: 25000,
      });

      await asAdmin('patch', `/api/orders/${order.id}`)
        .send({ exchangeRate: 26000 })
        .expect(204);

      expect(await getOrder(order.id)).toMatchObject({
        exchangeRate: 26000,
        totalVnd: 78000000,
      });
    });
  });

  describe('expired flag', () => {
    it('is true for an unfinished order past its due date', async () => {
      const order = await createOrder({ dueDate: '2020-01-01' });

      expect(await getOrder(order.id)).toMatchObject({ expired: true });
    });

    it('is false before the due date', async () => {
      const order = await createOrder({ dueDate: '2099-01-01' });

      expect((await getOrder(order.id)).expired).toBe(false);
    });

    it('is false once the order is cancelled', async () => {
      const order = await createThousandOrder({ dueDate: '2020-01-01' });

      await asAdmin('patch', `/api/orders/${order.id}`)
        .send({ status: 'CANCELLED' })
        .expect(204);

      expect((await getOrder(order.id)).expired).toBe(false);
    });
  });
});
