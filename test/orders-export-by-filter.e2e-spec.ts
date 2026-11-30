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

type OrderPage = {
  data: { id: string; code: string }[];
  pagination: { totalRecords: number };
};

describe('Orders export by filter (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;

  const getOrders = async (query: Record<string, string>) => {
    const response = await request(app.getHttpServer())
      .get('/api/orders')
      .query({ limit: 50, ...query })
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    const orderPage = response.body as OrderPage;
    expect(orderPage.pagination.totalRecords).toBe(orderPage.data.length);
    return orderPage.data;
  };

  // File mẫu có sẵn nhiều dòng trống nên `rowCount` không đổi; dòng dữ liệu là dòng có số thứ tự ở cột A.
  const countExportedRows = async (query: Record<string, string>) => {
    const response = await request(app.getHttpServer())
      .get('/api/orders/export-excel')
      .query(query)
      .set('Authorization', `Bearer ${accessToken}`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const workbook = new Workbook();
    await workbook.xlsx.load(response.body as ArrayBuffer);
    let exportedRowCount = 0;
    workbook.worksheets[0].eachRow((worksheetRow) => {
      if (typeof worksheetRow.getCell(1).value === 'number') {
        exportedRowCount += 1;
      }
    });
    return exportedRowCount;
  };

  const countRowsOfOrders = async (orders: { id: string }[]) =>
    countExportedRows({ orderIds: orders.map((order) => order.id).join(',') });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    // `orderIds` đi qua query string dạng "id1,id2" nên cần `transform` của pipe như `main.ts`.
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
  });

  afterAll(async () => {
    await app.close();
  });

  it('exports the same rows as the orders the list shows for a status filter', async () => {
    const draftOrders = await getOrders({ status: 'DRAFT' });
    expect(draftOrders.length).toBeGreaterThan(0);

    const draftRows = await countRowsOfOrders(draftOrders);

    expect(draftRows).toBeGreaterThan(0);
    expect(await countExportedRows({ status: 'DRAFT' })).toBe(draftRows);
  });

  it('exports the same rows as the orders the list shows for a keyword', async () => {
    const [{ code }] = await getOrders({});
    const matchedOrders = await getOrders({ q: code.toLowerCase() });
    expect(matchedOrders.length).toBeGreaterThan(0);

    const matchedRows = await countRowsOfOrders(matchedOrders);

    expect(matchedRows).toBeGreaterThan(0);
    expect(await countExportedRows({ q: code.toLowerCase() })).toBe(
      matchedRows,
    );
  });

  it('exports fewer rows for a filter than for no filter', async () => {
    expect(await countExportedRows({ status: 'DRAFT' })).toBeLessThan(
      await countExportedRows({}),
    );
  });

  it('returns not found for a summary PDF whose filter matches no order', async () => {
    await request(app.getHttpServer())
      .get('/api/orders/export-summary-pdf')
      .query({ q: 'zzz-no-such-order-zzz' })
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(404);
  });
});
