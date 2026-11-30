import {
  HttpStatus,
  INestApplication,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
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
type Page<TRecord> = {
  data: TRecord[];
  pagination: {
    limit: number;
    currentPage: number;
    totalRecords: number;
    totalPages: number;
  };
};
type ErrorBody = { errorCode?: string };
type PurchaseRequest = {
  id: string;
  code: string;
  status: string;
  note: string | null;
  department: { id: string };
  createdAt: string;
};
type PurchaseRequestDetail = PurchaseRequest & {
  items: {
    quantity: number;
    onHand: number;
    bomDemand: number;
    available: number;
    fromStock: number;
    item: { id: string; code: string; name: string; unit: { id: string } };
  }[];
  receipts: unknown[];
};
type LineInput = { itemId: string; quantity: number };

const withoutAccents = (text: string) =>
  text.normalize('NFD').replace(/\p{Diacritic}/gu, '');

// Ngày theo giờ Việt Nam như `vnToday()` ở BE.
const vnDate = (offsetDays = 0) =>
  new Date(Date.now() + 7 * 60 * 60 * 1000 + offsetDays * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

describe('Purchase requests list and detail (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let adminUserId: string;
  let departmentId: string;
  let otherDepartmentId: string | undefined;
  let unitId: string;
  let firstItem: { id: string; code: string; name: string };
  let secondItem: { id: string; code: string; name: string };
  let draftId: string;
  let pendingId: string;
  let approvedId: string;
  let rejectedId: string;
  let otherDepartmentRequestId: string | undefined;
  const codeSuffix = Date.now().toString(36).toUpperCase();
  let counter = 0;
  const nextName = (prefix: string) =>
    `${prefix}${codeSuffix}${String(++counter).padStart(2, '0')}`;

  // Cả bốn phiếu cùng một ngày cần (năm 2092, mỗi lần chạy một ngày) nên list lọc theo người đề
  // xuất và ngày cần chỉ trả đúng các phiếu của file này.
  const dayIndex = parseInt(codeSuffix, 36) % 336;
  const scopeDate = `2092-${String(Math.floor(dayIndex / 28) + 1).padStart(2, '0')}-${String((dayIndex % 28) + 1).padStart(2, '0')}`;
  const otherDate = `2093-${scopeDate.slice(5)}`;
  const scope = () => `requesterId=${adminUserId}&neededDate=${scopeDate}`;

  const authorized = (token: string, method: Method, path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
  const admin = (method: Method, path: string) =>
    authorized(adminToken, method, path);
  const errorCodeOf = (response: { body: unknown }) =>
    (response.body as ErrorBody).errorCode;

  const listPage = async (query: string) =>
    (
      await admin(
        'get',
        `/api/purchase-requests?${query}${query.includes('limit=') ? '' : '&limit=100'}`,
      ).expect(200)
    ).body as Page<PurchaseRequest>;
  const listIds = async (query: string) =>
    (await listPage(query)).data.map((purchaseRequest) => purchaseRequest.id);

  const createItem = async () => {
    const code = nextName('PRL');
    const name = `Vật tư tìm kiếm ${code}`;
    await admin('post', '/api/items')
      .send({ code, name, unitId, type: 'DIRECT' })
      .expect(204);
    const found = await admin('get', `/api/items?q=${code}`).expect(200);
    const [item] = (found.body as Page<{ id: string }>).data;
    return { id: item.id, code, name };
  };

  const createRequest = async (
    items: LineInput[],
    options: { neededDate?: string; departmentId?: string } = {},
  ) => {
    const note = nextName('Lý do list ');
    const neededDate = options.neededDate ?? scopeDate;
    await admin('post', '/api/purchase-requests')
      .send({
        neededDate,
        departmentId: options.departmentId ?? departmentId,
        note,
        items,
      })
      .expect(204);
    const found = await listPage(
      `requesterId=${adminUserId}&neededDate=${neededDate}&limit=100`,
    );
    return found.data.find((candidate) => candidate.note === note)!.id;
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
    const profile = await admin('get', '/api/users/me').expect(200);
    ({ userId: adminUserId, departmentId } = profile.body as {
      userId: string;
      departmentId: string;
    });
    const units = await admin('get', '/api/units').expect(200);
    unitId = (units.body as { id: string }[])[0].id;
    const departments = await request(app.getHttpServer())
      .get('/api/departments?limit=20')
      .expect(200);
    otherDepartmentId = (departments.body as Page<{ id: string }>).data.find(
      (department) => department.id !== departmentId,
    )?.id;

    firstItem = await createItem();
    secondItem = await createItem();

    // Bốn phiếu cùng ngày cần ở bốn trạng thái; phiếu bị từ chối lệch ngày cần để thử bộ lọc ngày.
    draftId = await createRequest([{ itemId: firstItem.id, quantity: 10 }]);
    pendingId = await createRequest([{ itemId: secondItem.id, quantity: 5 }]);
    await admin('post', `/api/purchase-requests/${pendingId}/send`).expect(204);
    approvedId = await createRequest([
      { itemId: firstItem.id, quantity: 3 },
      { itemId: secondItem.id, quantity: 4 },
    ]);
    await admin('post', `/api/purchase-requests/${approvedId}/send`).expect(
      204,
    );
    await admin('post', `/api/purchase-requests/${approvedId}/approve`).expect(
      204,
    );
    rejectedId = await createRequest([{ itemId: secondItem.id, quantity: 1 }], {
      neededDate: otherDate,
    });
    await admin('post', `/api/purchase-requests/${rejectedId}/send`).expect(
      204,
    );
    await admin('post', `/api/purchase-requests/${rejectedId}/reject`)
      .send({ reason: 'Chưa rõ nhu cầu' })
      .expect(204);
    if (otherDepartmentId) {
      otherDepartmentRequestId = await createRequest(
        [{ itemId: firstItem.id, quantity: 2 }],
        { departmentId: otherDepartmentId },
      );
    }
  });

  afterAll(async () => {
    await app.close();
  });

  describe('list filters', () => {
    it('scopes to the requester and the needed date', async () => {
      const scoped = await listIds(scope());

      expect(scoped).toEqual(
        expect.arrayContaining([draftId, pendingId, approvedId]),
      );
      expect(scoped).not.toContain(rejectedId);
    });

    it.each([
      ['DRAFT', () => draftId],
      ['PENDING_APPROVAL', () => pendingId],
      ['APPROVED', () => approvedId],
    ])('filters by status %s', async (status, expectedId) => {
      const page = await listPage(`${scope()}&status=${status}`);

      expect(page.data.map((purchaseRequest) => purchaseRequest.id)).toContain(
        expectedId(),
      );
      for (const purchaseRequest of page.data) {
        expect(purchaseRequest.status).toBe(status);
      }
    });

    it('finds the rejected request by status once the needed date matches', async () => {
      const page = await listPage(
        `requesterId=${adminUserId}&neededDate=${otherDate}&status=REJECTED&limit=100`,
      );

      expect(page.data.map((purchaseRequest) => purchaseRequest.id)).toContain(
        rejectedId,
      );
    });

    it('filters by an exact needed date', async () => {
      const page = await listPage(
        `requesterId=${adminUserId}&neededDate=${otherDate}&limit=100`,
      );

      const ids = page.data.map((purchaseRequest) => purchaseRequest.id);
      expect(ids).toContain(rejectedId);
      expect(ids).not.toContain(draftId);
    });

    it('filters by department', async () => {
      const page = await listPage(`${scope()}&departmentId=${departmentId}`);

      expect(page.data.length).toBeGreaterThan(0);
      for (const purchaseRequest of page.data) {
        expect(purchaseRequest.department.id).toBe(departmentId);
      }
      if (otherDepartmentId) {
        const otherPage = await listPage(
          `${scope()}&departmentId=${otherDepartmentId}`,
        );
        expect(
          otherPage.data.map((purchaseRequest) => purchaseRequest.id),
        ).toContain(otherDepartmentRequestId);
      }
    });

    it('filters by requester and returns nothing for a user who requested nothing', async () => {
      const byAdmin = await listIds(scope());
      const byStranger = await listIds(
        `requesterId=${randomUUID()}&neededDate=${scopeDate}`,
      );

      expect(byAdmin).toContain(draftId);
      expect(byStranger).toEqual([]);
    });

    it('filters by creation date in Vietnam time', async () => {
      const today = vnDate();
      const sameDay = await listIds(
        `${scope()}&createdStartDate=${today}&createdEndDate=${today}`,
      );
      const upToYesterday = await listIds(
        `${scope()}&createdEndDate=${vnDate(-1)}`,
      );
      const fromTomorrow = await listIds(
        `${scope()}&createdStartDate=${vnDate(1)}`,
      );

      expect(sameDay).toEqual(expect.arrayContaining([draftId, approvedId]));
      expect(upToYesterday).not.toContain(draftId);
      expect(fromTomorrow).not.toContain(draftId);
    });

    it('returns nothing for a production order or job that matches no request', async () => {
      expect(
        await listIds(`${scope()}&productionOrderId=${randomUUID()}`),
      ).toEqual([]);
      expect(
        await listIds(`${scope()}&productionJobId=${randomUUID()}`),
      ).toEqual([]);
    });

    it('rejects a malformed filter with 422', async () => {
      await admin('get', '/api/purchase-requests?status=BOGUS').expect(422);
      await admin('get', '/api/purchase-requests?requesterId=abc').expect(422);
      await admin('get', '/api/purchase-requests?departmentId=abc').expect(422);
      await admin('get', '/api/purchase-requests?neededDate=soon').expect(422);
      await admin('get', '/api/purchase-requests?limit=0').expect(422);
      await admin('get', '/api/purchase-requests?page=0').expect(422);
    });
  });

  describe('search', () => {
    it('matches the code of a request, ignoring case', async () => {
      const found = await listPage(`${scope()}`);
      const approved = found.data.find(
        (candidate) => candidate.id === approvedId,
      )!;

      const byCode = await listIds(`q=${approved.code.toLowerCase()}`);

      expect(byCode).toEqual([approvedId]);
    });

    it('matches the code of an item on a line', async () => {
      const byItemCode = await listIds(`q=${firstItem.code}&limit=100`);

      expect([...byItemCode].sort()).toEqual(
        [
          draftId,
          approvedId,
          ...(otherDepartmentRequestId ? [otherDepartmentRequestId] : []),
        ].sort(),
      );
    });

    it('matches the name of an item without accents', async () => {
      const byName = await listIds(
        `q=${encodeURIComponent(withoutAccents(secondItem.name))}&limit=100`,
      );

      expect([...byName].sort()).toEqual(
        [pendingId, approvedId, rejectedId].sort(),
      );
    });

    it('matches only the lines of a request with directKeyword', async () => {
      const found = await listPage(scope());
      const approved = found.data.find(
        (candidate) => candidate.id === approvedId,
      )!;

      const byItem = await listIds(`directKeyword=${firstItem.code}&limit=100`);
      const byRequestCode = await listIds(`directKeyword=${approved.code}`);

      expect(byItem).toEqual(expect.arrayContaining([draftId, approvedId]));
      expect(byItem).not.toContain(pendingId);
      expect(byRequestCode).toEqual([]);
    });

    it('combines q and directKeyword as an AND', async () => {
      const found = await listIds(
        `q=${secondItem.code}&directKeyword=${firstItem.code}&limit=100`,
      );

      expect(found).toEqual([approvedId]);
    });

    it('returns nothing for a keyword that matches no column', async () => {
      expect(await listIds(`q=zzz-${codeSuffix}-no-match`)).toEqual([]);
    });
  });

  describe('pagination and order', () => {
    it('reports the total and splits it into disjoint pages', async () => {
      const firstPage = await listPage(`${scope()}&limit=2&page=1`);
      const secondPage = await listPage(`${scope()}&limit=2&page=2`);
      const everything = await listPage(scope());

      const expectedTotal = everything.data.length;
      expect(firstPage.pagination).toMatchObject({
        limit: 2,
        currentPage: 1,
        totalRecords: expectedTotal,
        totalPages: Math.ceil(expectedTotal / 2),
      });
      expect(firstPage.data).toHaveLength(2);
      const firstIds = firstPage.data.map((candidate) => candidate.id);
      const secondIds = secondPage.data.map((candidate) => candidate.id);
      expect(firstIds.filter((id) => secondIds.includes(id))).toEqual([]);
      expect([...firstIds, ...secondIds]).toEqual(
        everything.data
          .slice(0, firstIds.length + secondIds.length)
          .map((candidate) => candidate.id),
      );
    });

    it('returns an empty page past the last one but keeps the total', async () => {
      const page = await listPage(`${scope()}&limit=2&page=50`);

      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBeGreaterThanOrEqual(3);
    });

    it('lists the newest request first and ignores the order parameter', async () => {
      const ascending = await listPage(`${scope()}&order=ASC`);
      const descending = await listPage(`${scope()}&order=DESC`);

      const createdTimes = ascending.data.map((candidate) =>
        Date.parse(candidate.createdAt),
      );
      expect(createdTimes).toEqual([...createdTimes].sort((a, b) => b - a));
      expect(ascending.data.map((candidate) => candidate.id)).toEqual(
        descending.data.map((candidate) => candidate.id),
      );
      expect(ascending.data[0].id).toBe(otherDepartmentRequestId ?? approvedId);
    });
  });

  describe('detail', () => {
    it('returns the lines with stock figures, the unit and the receipts', async () => {
      const response = await admin(
        'get',
        `/api/purchase-requests/${approvedId}`,
      ).expect(200);

      const detail = response.body as PurchaseRequestDetail;
      expect(detail).toMatchObject({ id: approvedId, status: 'APPROVED' });
      expect(detail.receipts).toEqual([]);
      expect(detail.items).toHaveLength(2);
      for (const line of detail.items) {
        expect(line.item.unit.id).toBe(unitId);
        expect(typeof line.onHand).toBe('number');
        expect(typeof line.bomDemand).toBe('number');
        expect(typeof line.available).toBe('number');
        expect(line.fromStock).toBe(0);
      }
      expect(detail.items.map((line) => line.quantity).sort()).toEqual([3, 4]);
    });

    it('answers 404 E112 for an unknown id and 400 for a malformed one', async () => {
      const unknown = await admin(
        'get',
        `/api/purchase-requests/${randomUUID()}`,
      ).expect(404);

      expect(errorCodeOf(unknown)).toBe(ErrorCode.E112);
      await admin('get', '/api/purchase-requests/abc').expect(400);
    });

    it('is not shadowed by the stuck route', async () => {
      await admin('get', '/api/purchase-requests/stuck').expect(200);
    });
  });

  describe('related notes', () => {
    it('lists the note of the request itself and nothing from the later documents', async () => {
      const response = await admin(
        'get',
        `/api/purchase-requests/${approvedId}/related-notes`,
      ).expect(200);

      const chain = response.body as {
        purchaseRequests: { id: string; code: string; note: string | null }[];
        quotations: unknown[];
        purchaseOrders: unknown[];
        inventoryReceipts: unknown[];
      };
      expect(chain.purchaseRequests.map((request) => request.id)).toEqual([
        approvedId,
      ]);
      expect(chain.quotations).toEqual([]);
      expect(chain.purchaseOrders).toEqual([]);
      expect(chain.inventoryReceipts).toEqual([]);
    });

    it('rejects a malformed id with 400', async () => {
      await admin('get', '/api/purchase-requests/abc/related-notes').expect(
        400,
      );
    });
  });

  describe('PDF export', () => {
    it('answers 404 E112 for an unknown request', async () => {
      const response = await admin(
        'get',
        `/api/purchase-requests/${randomUUID()}/export-pdf`,
      ).expect(404);

      expect(errorCodeOf(response)).toBe(ErrorCode.E112);
    });

    it('rejects a malformed id with 400', async () => {
      await admin('get', '/api/purchase-requests/abc/export-pdf').expect(400);
    });
  });
});
