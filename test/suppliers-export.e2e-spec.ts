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

describe('Suppliers Excel export (e2e)', () => {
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

  const supplierCode = (letter: string) => `E2E-EXP-${letter}-${codeSuffix}`;

  const createSupplier = (
    letter: string,
    status: 'ACTIVE' | 'PAUSED',
    representatives: { name: string; isPrimary?: boolean }[],
  ) =>
    request(app.getHttpServer())
      .post('/api/suppliers')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        code: supplierCode(letter),
        name: `Nhà cung cấp xuất Excel ${letter} ${codeSuffix}`,
        type: 'COMPANY',
        address: 'Địa chỉ thử',
        status,
        representatives,
      })
      .expect(201);

  beforeAll(async () => {
    await startApp();
    await createSupplier('A', 'ACTIVE', [
      { name: 'Người liên hệ thứ hai' },
      { name: 'Người đại diện chính', isPrimary: true },
    ]);
    await createSupplier('B', 'PAUSED', []);
  });

  afterAll(async () => {
    await app.close();
  });

  it('rejects a request without a token', () =>
    request(app.getHttpServer()).get('/api/suppliers/export').expect(401));

  it('rejects a user without suppliers:read with 403', async () => {
    await authorized(readerToken, '/api/suppliers/export').expect(403);
  });

  it('exports the columns of the list screen with the primary representative', async () => {
    const worksheetRows = await exportWorksheetRows(
      `/api/suppliers/export?q=E2E-EXP-&status=ACTIVE`,
    );

    expect(worksheetRows[0]).toEqual([
      'Mã NCC',
      'Tên nhà cung cấp',
      'Nhóm NCC',
      'Mã số thuế',
      'Đại diện / Người liên hệ',
      'Điện thoại',
      'Trạng thái',
    ]);
    const exportedSupplier = worksheetRows.find(
      (worksheetRow) => worksheetRow[0] === supplierCode('A'),
    );
    expect(exportedSupplier?.[4]).toBe('Người đại diện chính');
    expect(exportedSupplier?.[6]).toBe('Đang hoạt động');
  });

  it('applies the same filters as the list', async () => {
    const worksheetRows = await exportWorksheetRows(
      `/api/suppliers/export?q=${codeSuffix}&status=PAUSED`,
    );
    const listedSupplierPage = await request(app.getHttpServer())
      .get(`/api/suppliers?q=${codeSuffix}&status=PAUSED`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(
      worksheetRows.slice(1).map((worksheetRow) => worksheetRow[0]),
    ).toEqual([supplierCode('B')]);
    expect(
      (listedSupplierPage.body as { pagination: { totalRecords: number } })
        .pagination.totalRecords,
    ).toBe(1);
  });
});
