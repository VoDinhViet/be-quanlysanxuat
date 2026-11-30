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

const xlsxMime =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

describe('Inventory issues Excel export (e2e)', () => {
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

  beforeAll(async () => {
    await startApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects a request without a token', () =>
    request(app.getHttpServer())
      .get('/api/inventory-issues/export')
      .expect(401));

  it('rejects a user without inventory:read with 403', async () => {
    await authorized(readerToken, '/api/inventory-issues/export').expect(403);
  });

  it.each([
    ['material issues (not SALES)', 'excludeIssueType=SALES'],
    ['finished-goods issues (SALES)', 'issueType=SALES'],
  ])('exports as many %s as the list shows', async (_label, filter) => {
    const worksheetRows = await exportWorksheetRows(
      `/api/inventory-issues/export?${filter}`,
    );
    const listedIssuePage = await request(app.getHttpServer())
      .get(`/api/inventory-issues?${filter}&limit=1`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(worksheetRows[0][0]).toBe('Mã phiếu xuất');
    expect(worksheetRows.length - 1).toBe(
      (listedIssuePage.body as { pagination: { totalRecords: number } })
        .pagination.totalRecords,
    );
  });
});
