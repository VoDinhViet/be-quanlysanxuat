import {
  HttpStatus,
  INestApplication,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import { Workbook } from 'exceljs';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { ErrorCode } from './../src/constants/error-code.constant';
import { GlobalExceptionFilter } from './../src/filters/global-exception.filter';

// puppeteer chỉ có bản ESM nên jest không nạp được; trình duyệt giả không có `newPage` nên bước
// dựng PDF luôn báo E274 — test chỉ kiểm phần chạy trước bước đó.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

type Method = 'get' | 'post' | 'patch' | 'delete';
type CreatedOrder = { id: string; code: string };
type ErrorBody = { errorCode?: string };

const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

describe('Orders export (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let clientId: string;
  let clientCode: string;
  let clientName: string;
  let itemId: string;
  let itemCode: string;
  let itemName: string;
  const codeSuffix = Date.now().toString(36);
  let counter = 0;
  const createdOrderIds: string[] = [];

  let draftOrder: CreatedOrder;
  let foreignOrder: CreatedOrder;
  let pendingOrder: CreatedOrder;
  const draftBuyerPo = `POX${codeSuffix}`;

  const asAdmin = (method: Method, path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${adminToken}`);

  const createOrder = async (body: Record<string, unknown>) => {
    const response = await asAdmin('post', '/api/orders')
      .send({
        orderDate: '2026-11-30',
        dueDate: '2026-12-30',
        clientId,
        ...body,
      })
      .expect(201);
    const order = response.body as CreatedOrder;
    createdOrderIds.push(order.id);
    return order;
  };

  const errorOf = (response: { body: unknown }) =>
    (response.body as ErrorBody).errorCode;

  const downloadWorkbook = async (
    path: string,
    query: Record<string, string>,
  ) => {
    const response = await asAdmin('get', path)
      .query(query)
      .buffer(true)
      .parse((stream, callback) => {
        const chunks: Buffer[] = [];
        stream.on('data', (chunk: Buffer) => chunks.push(chunk));
        stream.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const workbook = new Workbook();
    await workbook.xlsx.load(response.body as ArrayBuffer);
    return { response, worksheet: workbook.worksheets[0] };
  };

  /** Dòng dữ liệu của file mẫu là dòng có số thứ tự ở cột A; dòng khung trống bị bỏ qua. */
  const exportedTrackingLines = async (
    query: Record<string, string>,
    path = '/api/orders/export-excel',
  ) => {
    const { worksheet } = await downloadWorkbook(path, query);
    const trackingLines: { number: number; cells: Record<string, unknown> }[] =
      [];
    worksheet.eachRow((worksheetRow) => {
      if (typeof worksheetRow.getCell(1).value === 'number') {
        const cell = (column: number) => worksheetRow.getCell(column).value;
        trackingLines.push({
          number: cell(1) as number,
          cells: {
            itemCode: cell(2),
            buyerPoNo: cell(3),
            clientCode: cell(4),
            clientName: cell(5),
            itemName: cell(6),
            unitName: cell(7),
            quantity: cell(8),
            unitPrice: cell(9),
            lineTotal: cell(10),
            deliveryStatus: cell(13),
            note: cell(16),
          },
        });
      }
    });
    return trackingLines;
  };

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
    clientCode = `KX${codeSuffix}${++counter}`.toUpperCase();
    clientName = `Khách xuất file ${clientCode}`;
    await asAdmin('post', '/api/clients')
      .send({
        code: clientCode,
        name: clientName,
        clientGroupId: clientGroup.id,
      })
      .expect(204);
    const clients = await asAdmin('get', `/api/clients?q=${clientCode}`);
    clientId = (clients.body as { data: { id: string }[] }).data[0].id;

    const units = await request(app.getHttpServer()).get('/api/units');
    const [unit] = units.body as { id: string }[];
    itemName = `Sản phẩm xuất file ${codeSuffix}`;
    await asAdmin('post', '/api/items')
      .send({ name: itemName, unitId: unit.id, clientId })
      .expect(204);
    const itemsFound = await asAdmin('get', `/api/items?q=${itemName}`);
    const [item] = (itemsFound.body as { data: { id: string; code: string }[] })
      .data;
    itemId = item.id;
    itemCode = item.code;

    // Một dòng huỷ không được xuất; dòng thứ hai chiết khấu 10%.
    draftOrder = await createOrder({
      buyerPoNo: draftBuyerPo,
      items: [
        { itemId, quantity: 2, unitPrice: 1000, sortOrder: 0, note: 'dòng 1' },
        {
          itemId,
          quantity: 5,
          unitPrice: 200,
          discountPercent: 10,
          sortOrder: 1,
          note: 'dòng 2',
        },
        {
          itemId,
          quantity: 9,
          unitPrice: 9999,
          sortOrder: 2,
          status: 'CANCELLED',
        },
      ],
    });
    foreignOrder = await createOrder({
      currency: 'USD',
      exchangeRate: 25000,
      items: [{ itemId, quantity: 2, unitPrice: 4.5 }],
    });
    pendingOrder = await createOrder({
      status: 'PENDING_CONFIRMATION',
      items: [{ itemId, quantity: 1, unitPrice: 10 }],
    });
  });

  afterAll(async () => {
    // Đơn nháp còn lại làm lệch bộ đếm của các e2e cũ (`limit: 50` lọc DRAFT) nên xoá hết.
    for (const orderId of createdOrderIds) {
      await asAdmin('post', `/api/orders/${orderId}/reject`).send({
        reason: 'dọn test',
      });
      await asAdmin('delete', `/api/orders/${orderId}`);
    }
    await app.close();
  });

  describe('export-excel', () => {
    it('returns an xlsx attachment with a timestamped file name', async () => {
      const { response } = await downloadWorkbook('/api/orders/export-excel', {
        orderIds: draftOrder.id,
      });

      expect(response.headers['content-type']).toContain(XLSX_MIME);
      expect(response.headers['content-disposition']).toMatch(
        /^attachment; filename="theo-doi-don-hang-.+\.xlsx"$/,
      );
    });

    it('serves the same file on the /export alias', async () => {
      const viaAlias = await exportedTrackingLines(
        { orderIds: draftOrder.id },
        '/api/orders/export',
      );
      const viaMain = await exportedTrackingLines({ orderIds: draftOrder.id });

      expect(viaAlias).toEqual(viaMain);
      expect(viaAlias).toHaveLength(2);
    });

    it('writes one numbered row per non-cancelled line with the order, client and product columns', async () => {
      const trackingLines = await exportedTrackingLines({
        orderIds: draftOrder.id,
      });

      expect(trackingLines.map((trackingLine) => trackingLine.number)).toEqual([
        1, 2,
      ]);
      expect(trackingLines[0].cells).toMatchObject({
        itemCode,
        buyerPoNo: draftBuyerPo,
        clientCode,
        clientName,
        itemName,
        quantity: 2,
        unitPrice: 1000,
        deliveryStatus: 'Chưa giao hàng',
        note: 'dòng 1',
      });
      expect(trackingLines[1].cells).toMatchObject({
        quantity: 5,
        unitPrice: 200,
        note: 'dòng 2',
      });
    });

    it('stores the line total as the system amount after the line discount', async () => {
      const trackingLines = await exportedTrackingLines({
        orderIds: draftOrder.id,
      });

      expect(trackingLines[0].cells.lineTotal).toMatchObject({ result: 2000 });
      expect(trackingLines[1].cells.lineTotal).toMatchObject({ result: 900 });
    });

    it('converts a foreign currency order to VND and writes its total as a plain number', async () => {
      const trackingLines = await exportedTrackingLines({
        orderIds: foreignOrder.id,
      });

      expect(trackingLines).toHaveLength(1);
      expect(trackingLines[0].cells).toMatchObject({
        unitPrice: 112500,
        lineTotal: 225000,
      });
    });

    it('exports several orders newest first when ids are comma separated', async () => {
      const trackingLines = await exportedTrackingLines({
        orderIds: `${draftOrder.id},${foreignOrder.id}`,
      });

      expect(trackingLines).toHaveLength(3);
      expect(trackingLines[0].cells.unitPrice).toBe(112500);
    });

    it('exports every order matching the filters when no ids are sent', async () => {
      const trackingLines = await exportedTrackingLines({ clientId });

      // 2 dòng của đơn nháp + 1 của đơn ngoại tệ + 1 của đơn chờ duyệt.
      expect(trackingLines).toHaveLength(4);
    });

    it('narrows the filtered export by status, keyword and due date', async () => {
      expect(
        await exportedTrackingLines({
          clientId,
          status: 'PENDING_CONFIRMATION',
        }),
      ).toHaveLength(1);
      expect(
        await exportedTrackingLines({
          clientId,
          q: draftBuyerPo.toLowerCase(),
        }),
      ).toHaveLength(2);
      expect(
        await exportedTrackingLines({ clientId, q: itemCode }),
      ).toHaveLength(4);
      expect(
        await exportedTrackingLines({ clientId, startDate: '2027-01-01' }),
      ).toHaveLength(0);
      expect(
        await exportedTrackingLines({ clientId, endDate: '2026-12-30' }),
      ).toHaveLength(4);
    });

    it('ignores the filters when ids are given', async () => {
      const trackingLines = await exportedTrackingLines({
        orderIds: pendingOrder.id,
        status: 'DRAFT',
      });

      expect(trackingLines).toHaveLength(1);
    });

    it('exports a template with no data trackingLines for a filter that matches nothing', async () => {
      expect(
        await exportedTrackingLines({ q: `khong-co-${codeSuffix}` }),
      ).toEqual([]);
    });

    it('leaves a deleted order out even when its id is asked for', async () => {
      const doomed = await createOrder({
        items: [{ itemId, quantity: 1, unitPrice: 1 }],
      });
      await asAdmin('delete', `/api/orders/${doomed.id}`).expect(204);

      expect(await exportedTrackingLines({ orderIds: doomed.id })).toEqual([]);
    });

    it.each([
      ['an empty id list', { orderIds: '' }],
      ['a malformed id', { orderIds: 'not-a-uuid' }],
      ['one malformed id among good ones', { orderIds: `${randomUUID()},x` }],
      ['an unknown status', { status: 'DONE' }],
      ['a malformed client id', { clientId: 'x' }],
    ])('rejects %s with 422', async (_label, query) => {
      await asAdmin('get', '/api/orders/export-excel').query(query).expect(422);
    });
  });

  describe('export-summary-pdf', () => {
    it('answers 404 E057 when the ids or filters match no order', async () => {
      const byIds = await asAdmin('get', '/api/orders/export-summary-pdf')
        .query({ orderIds: randomUUID() })
        .expect(404);
      const byFilter = await asAdmin('get', '/api/orders/export-summary-pdf')
        .query({ q: `khong-co-${codeSuffix}` })
        .expect(404);

      expect(errorOf(byIds)).toBe(ErrorCode.E057);
      expect(errorOf(byFilter)).toBe(ErrorCode.E057);
    });

    it('does not count a deleted order as a match', async () => {
      const doomed = await createOrder({});
      await asAdmin('delete', `/api/orders/${doomed.id}`).expect(204);

      await asAdmin('get', '/api/orders/export-summary-pdf')
        .query({ orderIds: doomed.id })
        .expect(404);
    });

    it.each([
      ['an empty id list', { orderIds: '' }],
      ['a malformed id', { orderIds: 'x' }],
      ['an unknown status', { status: 'DONE' }],
    ])('rejects %s with 422', async (_label, query) => {
      await asAdmin('get', '/api/orders/export-summary-pdf')
        .query(query)
        .expect(422);
    });

    it('gets past the not-found and size checks for matching orders and stops at the PDF renderer (E274)', async () => {
      const response = await asAdmin('get', '/api/orders/export-summary-pdf')
        .query({ orderIds: `${draftOrder.id},${foreignOrder.id}` })
        .expect(500);

      expect(errorOf(response)).toBe(ErrorCode.E274);
    });

    it('reaches the renderer for a filter that matches orders', async () => {
      const response = await asAdmin('get', '/api/orders/export-summary-pdf')
        .query({ clientId })
        .expect(500);

      expect(errorOf(response)).toBe(ErrorCode.E274);
    });
  });

  describe('export-pdf of one order', () => {
    it('answers 404 E057 for an unknown order', async () => {
      const response = await asAdmin(
        'get',
        `/api/orders/${randomUUID()}/export-pdf`,
      ).expect(404);

      expect(errorOf(response)).toBe(ErrorCode.E057);
    });

    it('answers 404 E057 for a deleted order', async () => {
      const doomed = await createOrder({});
      await asAdmin('delete', `/api/orders/${doomed.id}`).expect(204);

      await asAdmin('get', `/api/orders/${doomed.id}/export-pdf`).expect(404);
    });

    it('builds the form for an existing order and stops at the PDF renderer (E274)', async () => {
      const response = await asAdmin(
        'get',
        `/api/orders/${draftOrder.id}/export-pdf`,
      ).expect(500);

      expect(errorOf(response)).toBe(ErrorCode.E274);
    });
  });
});
