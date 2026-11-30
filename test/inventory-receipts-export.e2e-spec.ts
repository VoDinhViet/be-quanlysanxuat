import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Workbook } from 'exceljs';
import request from 'supertest';
import { App } from 'supertest/types';
import { vnToday } from '../src/common/utils/time';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

const xlsxMime =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

describe('Inventory receipts Excel export (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;
  let readerToken: string;
  const codeSuffix = Date.now().toString(36).toUpperCase();

  const authorized = (token: string, path: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

  const exportWorksheetRows = async (path: string): Promise<string[][]> => {
    const response = await authorized(accessToken, path).expect(200);
    expect(response.headers['content-type']).toContain(xlsxMime);
    const workbook = new Workbook();
    await workbook.xlsx.load(Buffer.from(response.body as Buffer) as never);
    const worksheetRows: string[][] = [];
    workbook.worksheets[0].eachRow((worksheetRow) => {
      const cellTexts: string[] = [];
      worksheetRow.eachCell({ includeEmpty: true }, (cell) =>
        cellTexts.push(cell.text),
      );
      worksheetRows.push(cellTexts);
    });
    return worksheetRows;
  };

  const login = async (identifier: string, password: string) => {
    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier, password })
      .expect(200);
    return (response.body as { accessToken: string }).accessToken;
  };

  // User chỉ có `orders:read` — đủ đăng nhập nhưng thiếu quyền của mọi route xuất ở file này.
  const createReaderToken = async () => {
    const roleCode = `EXPORT${codeSuffix}`;
    const username = roleCode.toLowerCase();
    const admin = (method: 'get' | 'post', path: string) =>
      request(app.getHttpServer())
        [method](path)
        .set('Authorization', `Bearer ${accessToken}`);

    await admin('post', '/api/roles')
      .send({ code: roleCode, name: roleCode, permissions: ['orders:read'] })
      .expect(204);
    const roles = await admin('get', `/api/roles?q=${roleCode}`).expect(200);
    const [role] = roles.body as { id: string }[];
    const profile = await admin('get', '/api/users/me').expect(200);
    const { departmentId } = profile.body as { departmentId: string };
    const positions = await admin(
      'get',
      `/api/positions?departmentId=${departmentId}&limit=1`,
    ).expect(200);
    const [position] = (positions.body as { data: { id: string }[] }).data;
    await admin('post', '/api/users')
      .send({
        fullName: `Export ${codeSuffix}`,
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

    return login(username, '123456');
  };

  const startApp = async () => {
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
    accessToken = await login('admin', '123456');
    readerToken = await createReaderToken();
  };

  const createdReceiptIds: string[] = [];
  let directItemId: string;

  const createReceipt = async (reason: string) => {
    const response = await request(app.getHttpServer())
      .post('/api/inventory-receipts')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        receiptType: 'OTHER',
        receiptDate: vnToday().toISOString().slice(0, 10),
        reason,
        items: [{ itemId: directItemId, quantity: 1 }],
      })
      .expect(201);
    const receipt = response.body as { id: string; code: string };
    createdReceiptIds.push(receipt.id);
    return receipt;
  };

  beforeAll(async () => {
    await startApp();
    const directs = await request(app.getHttpServer())
      .get('/api/inventory-directs?limit=1')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    directItemId = (directs.body as { data: { id: string }[] }).data[0].id;
  });

  afterAll(async () => {
    for (const receiptId of createdReceiptIds) {
      await request(app.getHttpServer())
        .delete(`/api/inventory-receipts/${receiptId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);
    }
    await app.close();
  });

  it('rejects a request without a token', () =>
    request(app.getHttpServer())
      .get('/api/inventory-receipts/export')
      .expect(401));

  it('rejects a user without inventory:read with 403', async () => {
    await authorized(readerToken, '/api/inventory-receipts/export').expect(403);
  });

  it('exports a receipt with the type and status labels of the list screen', async () => {
    const receipt = await createReceipt(`Lý do xuất Excel ${codeSuffix}`);

    const worksheetRows = await exportWorksheetRows(
      `/api/inventory-receipts/export?q=${receipt.code}`,
    );

    expect(worksheetRows[0][0]).toBe('Mã phiếu nhập');
    expect(worksheetRows).toHaveLength(2);
    expect(worksheetRows[1][0]).toBe(receipt.code);
    expect(worksheetRows[1][2]).toBe(`Lý do xuất Excel ${codeSuffix}`);
    expect(worksheetRows[1][4]).toBe('Nhập từ khác');
    expect(worksheetRows[1][6]).toBe('Nháp');
  });

  it('exports as many receipts as the list shows for the same filter', async () => {
    const filter = `receiptType=OTHER&status=DRAFT`;

    const worksheetRows = await exportWorksheetRows(
      `/api/inventory-receipts/export?${filter}`,
    );
    const listedReceiptPage = await request(app.getHttpServer())
      .get(`/api/inventory-receipts?${filter}&limit=1`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(worksheetRows.length - 1).toBe(
      (listedReceiptPage.body as { pagination: { totalRecords: number } })
        .pagination.totalRecords,
    );
  });
});
