import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Workbook } from 'exceljs';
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

type OrderItemLine = {
  item: { id: string };
  unitPrice: number;
  discountPercent: number;
  lineTotal: number;
};

type OrderTotals = {
  subtotal: number;
  total: number;
};

describe('Order item unit price with 4 decimals (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;
  let itemId: string;
  let orderId: string;

  const authorized = (
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${accessToken}`);

  const getOrderItems = async () => {
    const response = await authorized(
      'get',
      `/api/orders/${orderId}/items`,
    ).expect(200);
    return response.body as OrderItemLine[];
  };

  const getOrderTotals = async () => {
    const response = await authorized('get', `/api/orders/${orderId}`).expect(
      200,
    );
    return response.body as OrderTotals;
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

    const orderPage = await authorized('get', '/api/orders?limit=1').expect(
      200,
    );
    const [existingOrder] = (orderPage.body as { data: { id: string }[] }).data;
    const existingLines = await authorized(
      'get',
      `/api/orders/${existingOrder.id}/items`,
    ).expect(200);
    itemId = (existingLines.body as OrderItemLine[])[0].item.id;

    const created = await authorized('post', '/api/orders')
      .send({
        orderDate: '2026-11-30',
        dueDate: '2026-12-30',
        items: [
          { itemId, quantity: 3, unitPrice: 1025.1234, sortOrder: 0 },
          {
            itemId,
            quantity: 3,
            unitPrice: 1025.1234,
            discountPercent: 10,
            sortOrder: 1,
          },
        ],
      })
      .expect(201);
    orderId = (created.body as { id: string }).id;
  });

  afterAll(async () => {
    await authorized('delete', `/api/orders/${orderId}`);
    await app.close();
  });

  it('keeps the unit price and the line total with 4 decimals', async () => {
    const [plainLine, discountedLine] = await getOrderItems();

    expect(plainLine.unitPrice).toBe(1025.1234);
    expect(plainLine.lineTotal).toBe(3075.3702);
    expect(discountedLine.lineTotal).toBe(2767.8332);
  });

  it('rounds the subtotal and the total to 2 decimals', async () => {
    const orderTotals = await getOrderTotals();

    expect(orderTotals.subtotal).toBe(5843.2);
    expect(orderTotals.total).toBe(5843.2);
  });

  it('recalculates the line total with 4 decimals when the price is edited', async () => {
    await authorized('patch', `/api/orders/${orderId}`)
      .send({
        items: [{ itemId, quantity: 7, unitPrice: 0.3333 }],
      })
      .expect(204);

    const [editedLine] = await getOrderItems();
    expect(editedLine.unitPrice).toBe(0.3333);
    expect(editedLine.lineTotal).toBe(2.3331);
    expect((await getOrderTotals()).subtotal).toBe(2.33);
  });

  it('exports the 4 decimal unit price to Excel', async () => {
    await authorized('patch', `/api/orders/${orderId}`)
      .send({ items: [{ itemId, quantity: 3, unitPrice: 1025.1234 }] })
      .expect(204);

    const response = await authorized('get', '/api/orders/export-excel')
      .query({ orderIds: orderId })
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const workbook = new Workbook();
    await workbook.xlsx.load(response.body as ArrayBuffer);

    const unitPrices: unknown[] = [];
    workbook.worksheets[0].eachRow((worksheetRow) => {
      if (typeof worksheetRow.getCell(1).value === 'number') {
        unitPrices.push(worksheetRow.getCell(9).value);
      }
    });
    expect(unitPrices).toEqual([1025.1234]);
  });
});
