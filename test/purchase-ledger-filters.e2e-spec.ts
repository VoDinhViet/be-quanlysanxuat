import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { UnprocessableEntityException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import request from 'supertest';
import { App } from 'supertest/types';
import { GlobalExceptionFilter } from '../src/filters/global-exception.filter';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

type LedgerLine = {
  id: string;
  purchaseRequest: { id: string; code: string };
  item: { id: string; code: string };
  unit: { id: string };
  note: string | null;
  buyerPoNo: string | null;
  requestNote: string | null;
  quantity: number;
  quotedQuantity: number;
  orderedQuantity: number;
  receivedQuantity: number;
  neededDate: string;
  status: string;
};
type LedgerPage = {
  data: LedgerLine[];
  pagination: { totalRecords: number; totalPages: number };
};
type Page<T> = { data: T[] };
type PurchaseRequestListItem = { id: string; code: string; note: string };
// Dòng sổ cái = dòng đề xuất đã duyệt; trạng thái suy ra từ SL báo giá, đặt, nhập.
describe('Purchase ledger quantities and filters (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let readerToken: string;
  let noPermissionToken: string;
  let requesterToken: string;
  let requesterUserId: string;
  let adminUserId: string;
  let departmentId: string;
  let itemAId: string;
  let itemBId: string;
  let itemDId: string;
  const codeSuffix = Date.now().toString(36).toUpperCase();
  let counter = 0;
  const nextName = (prefix: string) => `${prefix}${codeSuffix}${++counter}`;

  const lineIds: Record<string, string> = {};
  let purchaseRequest1: PurchaseRequestListItem;
  let purchaseRequest2: PurchaseRequestListItem;
  let purchaseRequest3: PurchaseRequestListItem;
  let purchaseRequest4: PurchaseRequestListItem;

  const authorized = (
    token: string,
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
  const asAdmin = (method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
    authorized(adminToken, method, path);

  const readLedger = async (query: Record<string, string | number>) =>
    (
      await asAdmin('get', '/api/purchase-ledger')
        .query({ limit: 50, ...query })
        .expect(200)
    ).body as LedgerPage;

  // Mọi lần đọc đều khoá bằng `q` theo hậu tố của file này để không lẫn dữ liệu agent khác.
  const readMyLedger = (query: Record<string, string | number> = {}) =>
    readLedger({ q: codeSuffix, ...query });

  const createItem = async (code: string) => {
    const units = (await asAdmin('get', '/api/units').expect(200)).body as {
      id: string;
    }[];
    await asAdmin('post', '/api/items')
      .send({
        code,
        name: `Vật tư sổ mua ${code}`,
        type: 'DIRECT',
        unitId: units[0].id,
      })
      .expect(204);
    const found = (await asAdmin('get', `/api/items?q=${code}`).expect(200))
      .body as Page<{ id: string }>;
    return found.data[0].id;
  };

  const createRole = async (permissions: string[]) => {
    const code = nextName('LGR').toUpperCase();
    await asAdmin('post', '/api/roles')
      .send({ code, name: code, permissions })
      .expect(204);
    const roles = (await asAdmin('get', `/api/roles?q=${code}`).expect(200))
      .body as { id: string }[];
    return roles[0].id;
  };

  const createUserToken = async (permissions: string[]) => {
    const roleId = await createRole(permissions);
    const username = nextName('lgu').toLowerCase();
    const positions = (
      await request(app.getHttpServer())
        .get(`/api/positions?departmentId=${departmentId}&limit=1`)
        .expect(200)
    ).body as Page<{ id: string }>;
    await asAdmin('post', '/api/users')
      .send({
        fullName: `Người ${username}`,
        gender: 'OTHER',
        departmentId,
        positionId: positions.data[0].id,
        hireDate: '2026-01-01',
        credential: {
          username,
          email: `${username}@example.com`,
          password: '123456',
          roleId,
        },
      })
      .expect(204);
    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: username, password: '123456' })
      .expect(200);
    return (login.body as { accessToken: string }).accessToken;
  };

  const createPurchaseRequest = async (
    token: string,
    neededDate: string,
    lines: { itemId: string; quantity: number }[],
  ) => {
    const note = nextName('Lý do ');
    await authorized(token, 'post', '/api/purchase-requests')
      .send({ neededDate, departmentId, note, items: lines })
      .expect(204);
    const found = (
      await asAdmin('get', '/api/purchase-requests')
        .query({ limit: 50, directKeyword: codeSuffix })
        .expect(200)
    ).body as Page<PurchaseRequestListItem>;
    return found.data.find((purchaseRequest) => purchaseRequest.note === note)!;
  };

  const approvePurchaseRequest = async (
    purchaseRequestId: string,
    creatorToken = adminToken,
  ) => {
    await authorized(
      creatorToken,
      'post',
      `/api/purchase-requests/${purchaseRequestId}/send`,
    ).expect(204);
    await asAdmin(
      'post',
      `/api/purchase-requests/${purchaseRequestId}/approve`,
    ).expect(204);
  };

  const readRequestLineIds = async (purchaseRequestId: string) => {
    const detail = (
      await asAdmin(
        'get',
        `/api/purchase-requests/${purchaseRequestId}`,
      ).expect(200)
    ).body as { items: { id: string; item: { id: string } }[] };
    return new Map(detail.items.map((line) => [line.item.id, line.id]));
  };

  const exportRows = async (query: Record<string, string>) => {
    const response = await asAdmin('get', '/api/purchase-ledger/export')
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
    const [sheet] = workbook.worksheets;
    const values: (string | number | null)[][] = [];
    sheet.eachRow((row) => {
      const cells: (string | number | null)[] = [];
      for (let column = 1; column <= 12; column++) {
        cells.push(row.getCell(column).value as string | number | null);
      }
      values.push(cells);
    });
    return { response, sheetName: sheet.name, values };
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
    const profile = (await asAdmin('get', '/api/users/me').expect(200))
      .body as { userId: string; departmentId: string };
    adminUserId = profile.userId;
    departmentId = profile.departmentId;

    readerToken = await createUserToken(['purchasing:read']);
    noPermissionToken = await createUserToken(['purchase-requests:create']);
    requesterToken = await createUserToken([
      'purchase-requests:create',
      'purchase-requests:update',
    ]);
    requesterUserId = (
      (await authorized(requesterToken, 'get', '/api/users/me').expect(200))
        .body as { userId: string }
    ).userId;

    itemAId = await createItem(`LGA${codeSuffix}`);
    itemBId = await createItem(`LGB${codeSuffix}`);
    itemDId = await createItem(`LGD${codeSuffix}`);

    purchaseRequest1 = await createPurchaseRequest(adminToken, '2026-12-15', [
      { itemId: itemAId, quantity: 10 },
      { itemId: itemBId, quantity: 5 },
    ]);
    purchaseRequest2 = await createPurchaseRequest(adminToken, '2027-01-20', [
      { itemId: itemAId, quantity: 4 },
      { itemId: itemDId, quantity: 1 },
    ]);
    purchaseRequest3 = await createPurchaseRequest(adminToken, '2026-12-20', [
      { itemId: itemAId, quantity: 3 },
    ]);
    purchaseRequest4 = await createPurchaseRequest(
      requesterToken,
      '2026-12-31',
      [{ itemId: itemAId, quantity: 2 }],
    );
    await approvePurchaseRequest(purchaseRequest1.id);
    await approvePurchaseRequest(purchaseRequest2.id);
    await approvePurchaseRequest(purchaseRequest4.id, requesterToken);

    for (const [key, purchaseRequest] of [
      ['pr1', purchaseRequest1],
      ['pr2', purchaseRequest2],
      ['pr4', purchaseRequest4],
    ] as const) {
      const lineIdByItemId = await readRequestLineIds(purchaseRequest.id);
      for (const [itemId, lineId] of lineIdByItemId) {
        const itemKey =
          itemId === itemAId ? 'A' : itemId === itemBId ? 'B' : 'D';
        lineIds[`${key}${itemKey}`] = lineId;
      }
    }
    // Dòng không mua nữa thì rời sổ cái.
    await asAdmin(
      'patch',
      `/api/purchase-requests/${purchaseRequest2.id}/items/${lineIds.pr2D}/purchasable`,
    )
      .send({ requiresPurchase: false })
      .expect(204);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('filters, sorting and paging', () => {
    it('filters by request, item, requester and unknown ids', async () => {
      const byRequest = await readMyLedger({
        purchaseRequestId: purchaseRequest1.id,
      });
      const byItem = await readMyLedger({ itemId: itemBId });
      const byRequester = await readMyLedger({ requesterId: requesterUserId });
      const byAdmin = await readMyLedger({ requesterId: adminUserId });
      const unknownRequester = await readMyLedger({
        requesterId: '00000000-0000-4000-8000-000000000000',
      });
      const unknownOrder = await readMyLedger({
        productionOrderId: '00000000-0000-4000-8000-000000000000',
      });

      expect(byRequest.data.map((line) => line.id).sort()).toEqual(
        [lineIds.pr1A, lineIds.pr1B].sort(),
      );
      expect(byItem.data.map((line) => line.id)).toEqual([lineIds.pr1B]);
      expect(byRequester.data.map((line) => line.id)).toEqual([lineIds.pr4A]);
      expect(byAdmin.data.map((line) => line.id)).not.toContain(lineIds.pr4A);
      expect(byAdmin.pagination.totalRecords).toBe(3);
      expect(unknownRequester.data).toHaveLength(0);
      expect(unknownOrder.data).toHaveLength(0);
    });

    it('searches by request code, item code and item name, ignoring case and accents', async () => {
      const byRequestCode = await readLedger({
        q: purchaseRequest4.code.toLowerCase(),
      });
      const byItemCode = await readLedger({
        q: `lgb${codeSuffix}`.toLowerCase(),
      });
      const byItemName = await readLedger({
        q: `vat tu so mua LGB${codeSuffix}`,
      });

      expect(byRequestCode.data.map((line) => line.id)).toEqual([lineIds.pr4A]);
      expect(byItemCode.data.map((line) => line.id)).toEqual([lineIds.pr1B]);
      expect(byItemName.data.map((line) => line.id)).toEqual([lineIds.pr1B]);
    });

    it('filters by needed date range inclusively', async () => {
      const december = await readMyLedger({
        neededStartDate: '2026-12-15',
        neededEndDate: '2026-12-31',
      });
      const onlyJanuary = await readMyLedger({ neededStartDate: '2027-01-01' });
      const untilDecember15 = await readMyLedger({
        neededEndDate: '2026-12-15',
      });

      expect(december.data.map((line) => line.id).sort()).toEqual(
        [lineIds.pr1A, lineIds.pr1B, lineIds.pr4A].sort(),
      );
      expect(onlyJanuary.data.map((line) => line.id)).toEqual([lineIds.pr2A]);
      expect(untilDecember15.data.map((line) => line.id).sort()).toEqual(
        [lineIds.pr1A, lineIds.pr1B].sort(),
      );
    });

    it('filters by creation date range in Vietnam days', async () => {
      const today = new Date(Date.now() + 7 * 3_600_000)
        .toISOString()
        .slice(0, 10);
      const sameDay = await readMyLedger({
        createdStartDate: today,
        createdEndDate: today,
      });
      const beforeToday = await readMyLedger({ createdEndDate: '2020-01-01' });
      const afterToday = await readMyLedger({ createdStartDate: '2100-01-01' });

      expect(sameDay.pagination.totalRecords).toBe(4);
      expect(beforeToday.data).toHaveLength(0);
      expect(afterToday.data).toHaveLength(0);
    });

    it('sorts by request code descending then item code and pages consistently', async () => {
      const whole = await readMyLedger();
      const pageOne = await readMyLedger({ limit: 3, page: 1 });
      const pageTwo = await readMyLedger({ limit: 3, page: 2 });

      const requestCodes = whole.data.map((line) => line.purchaseRequest.code);
      expect(requestCodes).not.toContain(purchaseRequest3.code);
      expect(requestCodes).toEqual(
        [...requestCodes].sort((first, second) => second.localeCompare(first)),
      );
      expect(whole.data.slice(-2).map((line) => line.item.code)).toEqual([
        `LGA${codeSuffix}`,
        `LGB${codeSuffix}`,
      ]);
      expect(pageOne.data).toHaveLength(3);
      expect(pageTwo.data).toHaveLength(1);
      expect(pageOne.pagination).toMatchObject({
        totalRecords: 4,
        totalPages: 2,
      });
      expect([...pageOne.data, ...pageTwo.data].map((line) => line.id)).toEqual(
        whole.data.map((line) => line.id),
      );
    });
  });

  describe('export', () => {
    it('writes one sheet row per line with the same filter as the list', async () => {
      const { sheetName, values } = await exportRows({ q: codeSuffix });

      expect(sheetName).toBe('Sổ cái mua hàng');
      expect(values[0]).toEqual([
        'Mã đề xuất',
        'Mã vật tư',
        'Tên vật tư',
        'Đơn vị tính',
        'PO liên quan / Lý do',
        'SL cần mua',
        'SL đặt mua',
        'SL đã nhập kho',
        'Trạng thái',
        'Ngày cần',
        'Ghi chú',
        'Ngày tạo',
      ]);
      expect(values).toHaveLength(5);
    });

    it('shows the status label, quantities and the reason when there is no customer PO', async () => {
      const { values } = await exportRows({
        q: `LGB${codeSuffix}`,
        status: 'WAITING_TO_PURCHASE',
      });

      expect(values).toHaveLength(2);
      const [, line] = values;
      expect(line.slice(0, 2)).toEqual([
        purchaseRequest1.code,
        `LGB${codeSuffix}`,
      ]);
      expect(line[4]).toBe(purchaseRequest1.note);
      expect(line.slice(5, 9)).toEqual([5, 0, 0, 'Chờ mua']);
      expect(line[9]).toBe('15/12/2026');
    });

    it('sets the attachment headers', async () => {
      const { response } = await exportRows({ q: codeSuffix });

      expect(response.headers['content-type']).toContain('spreadsheetml.sheet');
      expect(response.headers['content-disposition']).toMatch(
        /attachment; filename="so-cai-mua-hang-.*\.xlsx"/,
      );
    });

    it('applies the requester and status filters to the export too', async () => {
      const byRequester = await exportRows({
        q: codeSuffix,
        requesterId: requesterUserId,
      });
      const byStatus = await exportRows({
        q: codeSuffix,
        status: 'WAITING_TO_PURCHASE',
      });

      expect(byRequester.values).toHaveLength(2);
      expect(byRequester.values[1][0]).toBe(purchaseRequest4.code);
      expect(byStatus.values.length - 1).toBe(
        (await readMyLedger({ status: 'WAITING_TO_PURCHASE' })).pagination
          .totalRecords,
      );
    });
  });

  describe('access and validation', () => {
    it.each(['/api/purchase-ledger', '/api/purchase-ledger/export'])(
      'rejects %s without a token with 401',
      (path) => request(app.getHttpServer()).get(path).expect(401),
    );

    it.each(['/api/purchase-ledger', '/api/purchase-ledger/export'])(
      'rejects %s for a user without purchasing:read with 403',
      (path) => authorized(noPermissionToken, 'get', path).expect(403),
    );

    it.each(['/api/purchase-ledger', '/api/purchase-ledger/export'])(
      'serves %s to a user with only purchasing:read',
      (path) => authorized(readerToken, 'get', path).expect(200),
    );

    it.each([
      ['status', 'SHIPPED'],
      ['requesterId', 'not-a-uuid'],
      ['itemId', '123'],
      ['neededStartDate', 'yesterday'],
      ['hasRemainingQuotation', 'maybe'],
    ])('rejects a bad %s with 422', async (field, value) => {
      await asAdmin('get', '/api/purchase-ledger')
        .query({ [field]: value })
        .expect(422);
      await asAdmin('get', '/api/purchase-ledger/export')
        .query({ [field]: value })
        .expect(422);
    });

    it('rejects a page of zero rows with 422', () =>
      asAdmin('get', '/api/purchase-ledger').query({ limit: 0 }).expect(422));
  });
});
