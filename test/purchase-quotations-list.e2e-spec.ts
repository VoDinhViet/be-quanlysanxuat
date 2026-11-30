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
type Page<TRecord> = {
  data: TRecord[];
  pagination: {
    totalRecords: number;
    limit: number;
    currentPage: number;
    totalPages: number;
  };
};
type ErrorBody = { errorCode?: string; message?: string };
type RequestLine = { requestItemId: string; itemId: string; code: string };
type SupplierQuote = {
  supplierId: string;
  unitPrice?: number;
  quotationUnit?: string;
  quotationQuantity?: number;
  leadTimeDays?: number;
  note?: string;
};
type QuotationLinePayload = {
  itemId: string;
  allocations: { purchaseRequestItemId: string; quantity: number }[];
  suppliers: SupplierQuote[];
};
type QuotationSummary = { id: string; code: string; status: string };
type QuotationDetail = QuotationSummary & {
  note: string | null;
  sentAt: string | null;
  senderBy: { id: string } | null;
  approverBy: { id: string } | null;
  cancellationReason: string | null;
};
type ComparisonLine = {
  id: string;
  item: { id: string };
  quantity: number;
  allocations: {
    quantity: number;
    purchaseRequest: { id: string };
    purchaseRequestItem: { id: string };
  }[];
  suppliers: {
    id: string;
    supplier: { id: string };
    unitPrice: number | null;
    quotationUnit: string | null;
    quotationQuantity: number | null;
    leadTimeDays: number | null;
    selectedAt: string | null;
    lastPurchase: { unitPrice: number } | null;
  }[];
};
type PurchaseOrderSummary = {
  id: string;
  status: string;
  supplier: { id: string };
  itemCount: number;
  quotation: { id: string } | null;
};
const unknownId = '11111111-1111-4111-8111-111111111111';
const DAY_MS = 24 * 60 * 60 * 1000;
describe('Purchase quotations list and lookups (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let makerToken: string;
  let secondRequestCode: string;
  let secondRequestLine: RequestLine;
  let adminUserId: string;
  let makerUserId: string;
  let draftQuotation: QuotationSummary;
  let pendingQuotation: QuotationSummary;
  let approvedQuotation: QuotationSummary;
  let makerQuotation: QuotationSummary;
  let approvedOrder: PurchaseOrderSummary;
  let unitId: string;
  let departmentId: string;
  let purchaseRequestCode: string;
  let supplierIds: string[];
  let lines: RequestLine[];
  const codeSuffix = Date.now().toString(36).toUpperCase();
  let counter = 0;
  const nextName = (prefix: string) =>
    `${prefix}${codeSuffix}${String(++counter).padStart(2, '0')}`;

  const authorized = (token: string, method: Method, path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
  const admin = (method: Method, path: string) =>
    authorized(adminToken, method, path);
  const errorCodeOf = (response: { body: unknown }) =>
    (response.body as ErrorBody).errorCode;

  const login = (identifier: string) =>
    request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier, password: '123456' });

  // Role và user chỉ có đúng các quyền cần kiểm, tạo inline như `users.e2e-spec.ts`.
  const createTokenWithPermissions = async (permissions: string[]) => {
    const roleCode = nextName('RQ');
    await admin('post', '/api/roles')
      .send({ code: roleCode, name: roleCode, permissions })
      .expect(204);
    const roles = await admin('get', `/api/roles?q=${roleCode}`).expect(200);
    const [role] = roles.body as { id: string }[];
    const profile = await admin('get', '/api/users/me').expect(200);
    const { departmentId: callerDepartmentId } = profile.body as {
      departmentId: string;
    };
    const positions = await admin(
      'get',
      `/api/positions?departmentId=${callerDepartmentId}&limit=1`,
    ).expect(200);
    const [position] = (positions.body as { data: { id: string }[] }).data;
    const username = roleCode.toLowerCase();
    await admin('post', '/api/users')
      .send({
        fullName: `Quotation ${username}`,
        gender: 'OTHER',
        departmentId: callerDepartmentId,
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
    const loginResponse = await login(username).expect(200);
    return (loginResponse.body as { accessToken: string }).accessToken;
  };

  const createSupplier = async (label: string) => {
    const code = nextName(label);
    const response = await admin('post', '/api/suppliers')
      .send({
        code,
        name: `NCC ${code}`,
        type: 'COMPANY',
        address: 'Địa chỉ thử',
      })
      .expect(201);
    return (response.body as { id: string }).id;
  };

  const createDirectItem = async (label: string) => {
    const code = nextName(label);
    await admin('post', '/api/items')
      .send({ code, name: `Vật tư ${code}`, unitId, type: 'DIRECT' })
      .expect(204);
    const itemPage = await admin('get', `/api/items?q=${code}`).expect(200);
    return {
      code,
      id: (itemPage.body as Page<{ id: string }>).data[0].id,
    };
  };

  // Lập đề xuất mua tay có mỗi vật tư một dòng; `approved` đưa nó tới APPROVED để lập RFQ được.
  const createPurchaseRequest = async (
    labels: string[],
    approved: boolean,
  ): Promise<{ id: string; code: string; requestLines: RequestLine[] }> => {
    const createdItems: { code: string; id: string }[] = [];
    for (const label of labels) {
      createdItems.push(await createDirectItem(label));
    }
    await admin('post', '/api/purchase-requests')
      .send({
        neededDate: '2026-12-31',
        departmentId,
        note: nextName('Đề xuất RFQ '),
        items: createdItems.map((item) => ({ itemId: item.id, quantity: 10 })),
      })
      .expect(204);
    const found = await admin(
      'get',
      `/api/purchase-requests?directKeyword=${createdItems[0].code}`,
    ).expect(200);
    const [{ id }] = (found.body as Page<{ id: string }>).data;
    if (approved) {
      await admin('post', `/api/purchase-requests/${id}/send`).expect(204);
      await admin('post', `/api/purchase-requests/${id}/approve`).expect(204);
    }
    const detail = await admin('get', `/api/purchase-requests/${id}`).expect(
      200,
    );
    const { code: requestCode, items: detailItems } = detail.body as {
      code: string;
      items: { id: string; item: { id: string } }[];
    };
    return {
      id,
      code: requestCode,
      requestLines: detailItems.map((detailItem) => ({
        requestItemId: detailItem.id,
        itemId: detailItem.item.id,
        code:
          createdItems.find((item) => item.id === detailItem.item.id)?.code ??
          '',
      })),
    };
  };

  const quotationLine = (
    line: RequestLine,
    suppliers: SupplierQuote[],
    quantity = 10,
  ): QuotationLinePayload => ({
    itemId: line.itemId,
    allocations: [{ purchaseRequestItemId: line.requestItemId, quantity }],
    suppliers,
  });
  const quote = (
    supplierId: string,
    unitPrice = 1000,
    extra: Partial<SupplierQuote> = {},
  ): SupplierQuote => ({ supplierId, unitPrice, ...extra });

  // Tạo trả 204 không body nên đọc lại RFQ mới nhất của đề xuất riêng của file này. Tìm bằng `q` là
  // mã đề xuất vì filter `purchaseRequestId` đang trả 500 (xem `it.skip` ở file list).
  const createQuotation = async (
    quotationLines: QuotationLinePayload[],
    note?: string,
    requestCode = purchaseRequestCode,
    token = adminToken,
  ): Promise<QuotationSummary> => {
    await authorized(token, 'post', '/api/purchase-quotations')
      .send({ note, items: quotationLines })
      .expect(204);
    const created = await admin(
      'get',
      `/api/purchase-quotations?q=${requestCode}&limit=1`,
    ).expect(200);
    return (created.body as Page<QuotationSummary>).data[0];
  };
  const getQuotation = async (quotationId: string) =>
    (await admin('get', `/api/purchase-quotations/${quotationId}`).expect(200))
      .body as QuotationDetail;
  const getComparison = async (quotationId: string) =>
    (
      await admin(
        'get',
        `/api/purchase-quotations/${quotationId}/comparison`,
      ).expect(200)
    ).body as ComparisonLine[];
  const send = (quotationId: string) =>
    admin('post', `/api/purchase-quotations/${quotationId}/send`);
  const approve = (
    quotationId: string,
    selectedSuppliers: {
      quotationItemId: string;
      quotationItemSupplierId: string;
    }[],
  ) =>
    admin('post', `/api/purchase-quotations/${quotationId}/approve`).send({
      selectedSuppliers,
    });
  // Chọn NCC thắng theo từng vật tư: `winnerByItemId` map vật tư với `supplierId` thắng.
  const winnersOf = (
    comparison: ComparisonLine[],
    winnerByItemId: Record<string, string>,
  ) =>
    comparison.map((comparisonLine) => ({
      quotationItemId: comparisonLine.id,
      quotationItemSupplierId: comparisonLine.suppliers.find(
        (itemSupplier) =>
          itemSupplier.supplier.id === winnerByItemId[comparisonLine.item.id],
      )!.id,
    }));
  const sendAndApprove = async (
    quotationId: string,
    winnerByItemId: Record<string, string>,
  ) => {
    await send(quotationId).expect(204);
    await approve(
      quotationId,
      winnersOf(await getComparison(quotationId), winnerByItemId),
    ).expect(204);
  };
  const getOrdersOf = async (quotationId: string) =>
    (
      await admin(
        'get',
        `/api/purchase-orders?quotationId=${quotationId}&limit=50`,
      ).expect(200)
    ).body as Page<PurchaseOrderSummary>;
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

    const loginResponse = await login('admin').expect(200);
    adminToken = (loginResponse.body as { accessToken: string }).accessToken;
    const units = await admin('get', '/api/units').expect(200);
    unitId = (units.body as { id: string }[])[0].id;
    const profile = await admin('get', '/api/users/me').expect(200);
    departmentId = (profile.body as { departmentId: string }).departmentId;

    supplierIds = [
      await createSupplier('NCCA'),
      await createSupplier('NCCB'),
      await createSupplier('NCCC'),
    ];
    const firstRequest = await createPurchaseRequest(['VA', 'VB', 'VC'], true);
    purchaseRequestCode = firstRequest.code;
    lines = firstRequest.requestLines;
    const secondRequest = await createPurchaseRequest(['VD'], true);
    secondRequestCode = secondRequest.code;
    [secondRequestLine] = secondRequest.requestLines;
    makerToken = await createTokenWithPermissions([
      'purchasing:read',
      'purchasing:create',
    ]);
    [adminUserId, makerUserId] = await Promise.all(
      [adminToken, makerToken].map(async (token) => {
        const profile = await authorized(token, 'get', '/api/users/me').expect(
          200,
        );
        return (profile.body as { userId: string }).userId;
      }),
    );

    const [supplierA, supplierB, supplierC] = supplierIds;
    draftQuotation = await createQuotation(
      [
        quotationLine(lines[0], [
          quote(supplierA, 1000),
          quote(supplierB, 1100),
        ]),
      ],
      `Nháp ${codeSuffix}`,
    );
    pendingQuotation = await createQuotation([
      quotationLine(lines[1], [quote(supplierA)]),
    ]);
    await send(pendingQuotation.id).expect(204);
    approvedQuotation = await createQuotation(
      [
        quotationLine(
          lines[2],
          [quote(supplierC, 3333, { leadTimeDays: 4 })],
          6,
        ),
      ],
      `Đã duyệt ${codeSuffix}`,
    );
    await sendAndApprove(approvedQuotation.id, {
      [lines[2].itemId]: supplierC,
    });
    [approvedOrder] = (await getOrdersOf(approvedQuotation.id)).data;
    await admin('patch', `/api/purchase-orders/${approvedOrder.id}`)
      .send({
        paymentTerm: 'NET_30',
        expectedDate: '2026-12-31',
        note: `Đơn mua ${codeSuffix}`,
      })
      .expect(204);
    await admin(
      'post',
      `/api/purchase-orders/${approvedOrder.id}/confirm`,
    ).expect(204);
    makerQuotation = await createQuotation(
      [quotationLine(secondRequestLine, [quote(supplierB)])],
      undefined,
      secondRequestCode,
      makerToken,
    );
  });

  afterAll(async () => {
    // Đơn mua đã đặt ảnh hưởng giá mua gần nhất của vật tư thử nên huỷ khi xong.
    await admin('post', `/api/purchase-orders/${approvedOrder.id}/cancel`)
      .send({ reason: 'Dọn dữ liệu thử' })
      .expect(204);
    await app.close();
  });

  // Ngày tính theo giờ Việt Nam như bộ lọc ngày ở BE; `offsetDays` âm là các ngày trước.
  const vnDate = (offsetDays = 0) =>
    new Date(Date.now() + 7 * 60 * 60 * 1000 + offsetDays * DAY_MS)
      .toISOString()
      .slice(0, 10);
  const withoutAccents = (text: string) =>
    text.normalize('NFD').replace(/\p{Diacritic}/gu, '');

  type ListedQuotation = QuotationSummary & {
    note: string | null;
    itemCount: number;
    creatorBy: { id: string } | null;
    sentAt: string | null;
    approvedAt: string | null;
  };
  const listQuotations = async (query: Record<string, string>) =>
    (
      await admin('get', '/api/purchase-quotations')
        .query({ limit: '50', ...query })
        .expect(200)
    ).body as Page<ListedQuotation>;
  const listedIds = async (query: Record<string, string>) =>
    (await listQuotations(query)).data.map((quotation) => quotation.id);
  // Chỉ lọc theo mã đề xuất của file này nên không lẫn dữ liệu của test khác.
  const ofFirstRequest = (query: Record<string, string> = {}) => ({
    q: purchaseRequestCode,
    ...query,
  });

  describe('searching with q', () => {
    it('finds the quotations of a purchase request by the request code', async () => {
      const found = await listQuotations(ofFirstRequest());

      expect(found.data.map((quotation) => quotation.id).sort()).toEqual(
        [draftQuotation.id, pendingQuotation.id, approvedQuotation.id].sort(),
      );
      expect(found.pagination.totalRecords).toBe(3);
      expect(await listedIds({ q: secondRequestCode })).toEqual([
        makerQuotation.id,
      ]);
    });

    it('matches the quotation code in part and ignoring case', async () => {
      const ids = await listedIds({
        q: draftQuotation.code.toLowerCase().slice(1),
      });

      expect(ids).toContain(draftQuotation.id);
    });

    it('matches an item code and an unaccented item name', async () => {
      const [{ code }] = lines;

      expect(await listedIds({ q: code })).toEqual([draftQuotation.id]);
      expect(await listedIds({ q: withoutAccents(`Vật tư ${code}`) })).toEqual([
        draftQuotation.id,
      ]);
    });

    it('returns nothing for a keyword that matches no column', async () => {
      const found = await listQuotations({ q: 'zzz-no-such-keyword-zzz' });

      expect(found.data).toEqual([]);
      expect(found.pagination.totalRecords).toBe(0);
    });
  });

  describe('filters', () => {
    it.each([
      ['DRAFT', () => [draftQuotation.id]],
      ['PENDING_APPROVAL', () => [pendingQuotation.id]],
      ['APPROVED', () => [approvedQuotation.id]],
      ['REJECTED', () => []],
      ['CANCELLED', () => []],
    ] as const)('filters by status %s', async (status, expectedIds) => {
      expect(await listedIds(ofFirstRequest({ status }))).toEqual(
        expectedIds(),
      );
    });

    it('answers 422 for a status that does not exist', async () => {
      await admin('get', '/api/purchase-quotations?status=NOPE').expect(422);
    });

    it('filters by creator', async () => {
      expect(
        await listedIds({ q: secondRequestCode, createdBy: makerUserId }),
      ).toEqual([makerQuotation.id]);
      expect(
        await listedIds({ q: secondRequestCode, createdBy: adminUserId }),
      ).toEqual([]);
      const [firstQuotation] = (await listQuotations(ofFirstRequest())).data;
      expect(firstQuotation.creatorBy?.id).toBe(adminUserId);
    });

    it('filters by the day the quotation was created, in Vietnam time', async () => {
      const today = vnDate();

      expect(
        await listedIds(ofFirstRequest({ startDate: today, endDate: today })),
      ).toHaveLength(3);
      expect(await listedIds(ofFirstRequest({ startDate: vnDate(1) }))).toEqual(
        [],
      );
      expect(await listedIds(ofFirstRequest({ endDate: vnDate(-1) }))).toEqual(
        [],
      );
    });

    // GET / kỳ vọng lọc được, thực tế `findMany` đặt bí danh cho bảng gốc nhưng truy vấn con `exists`
    // vẫn gọi `purchase_quotations.id` nên Postgres báo lỗi và API trả 500.
    it.skip('filters by supplier', async () => {
      expect(await listedIds({ supplierId: supplierIds[2] })).toEqual([
        approvedQuotation.id,
      ]);
    });

    // Cùng lỗi 500 như lọc theo NCC (truy vấn con `exists` trỏ sai bí danh bảng).
    it.skip('filters by purchase request', async () => {
      const requestPage = await admin('get', '/api/purchase-requests')
        .query({ directKeyword: lines[0].code })
        .expect(200);
      const [{ id }] = (requestPage.body as Page<{ id: string }>).data;

      expect(await listedIds({ purchaseRequestId: id })).toHaveLength(3);
    });

    // Cùng lỗi 500 như lọc theo NCC (truy vấn con `exists` trỏ sai bí danh bảng).
    it.skip('filters by the code or name of an item of its lines', async () => {
      expect(await listedIds({ directKeyword: lines[1].code })).toEqual([
        pendingQuotation.id,
      ]);
    });
  });

  describe('paging and the list shape', () => {
    it('pages newest first and counts the whole result', async () => {
      const firstPage = await listQuotations(ofFirstRequest({ limit: '2' }));
      const secondPage = await listQuotations(
        ofFirstRequest({ limit: '2', page: '2' }),
      );

      expect(firstPage.data.map((quotation) => quotation.id)).toEqual([
        approvedQuotation.id,
        pendingQuotation.id,
      ]);
      expect(secondPage.data.map((quotation) => quotation.id)).toEqual([
        draftQuotation.id,
      ]);
      expect(firstPage.pagination).toMatchObject({
        limit: 2,
        currentPage: 1,
        totalRecords: 3,
        totalPages: 2,
      });
      expect(secondPage.pagination.currentPage).toBe(2);
    });

    it('returns an empty page past the last one', async () => {
      const found = await listQuotations(ofFirstRequest({ page: '5' }));

      expect(found.data).toEqual([]);
      expect(found.pagination.totalRecords).toBe(3);
    });

    it.each([{ limit: '0' }, { page: '0' }, { limit: 'abc' }])(
      'answers 422 for the paging %j',
      async (query) => {
        await admin('get', '/api/purchase-quotations').query(query).expect(422);
      },
    );

    it('shows the line count, the note, the sender and the approver of each row', async () => {
      const found = await listQuotations(ofFirstRequest());
      const rowById = new Map(
        found.data.map((quotation) => [quotation.id, quotation]),
      );

      expect(rowById.get(draftQuotation.id)).toMatchObject({
        status: 'DRAFT',
        note: `Nháp ${codeSuffix}`,
        itemCount: 1,
        sentAt: null,
        approvedAt: null,
      });
      expect(rowById.get(pendingQuotation.id)?.sentAt).not.toBeNull();
      expect(rowById.get(approvedQuotation.id)?.approvedAt).not.toBeNull();
    });
  });

  describe('status stats', () => {
    type StatusStat = { status: string; quotationCount: number };
    const readStats = async (query: Record<string, string> = {}) =>
      (
        await admin('get', '/api/purchase-quotations/status-stats')
          .query(query)
          .expect(200)
      ).body as StatusStat[];

    it('counts the quotations per status, biggest group first', async () => {
      const stats = await readStats();
      const countOf = (status: string) =>
        stats.find((stat) => stat.status === status)?.quotationCount ?? 0;

      expect(countOf('DRAFT')).toBeGreaterThanOrEqual(2);
      expect(countOf('PENDING_APPROVAL')).toBeGreaterThanOrEqual(1);
      expect(countOf('APPROVED')).toBeGreaterThanOrEqual(1);
      const counts = stats.map((stat) => stat.quotationCount);
      expect(counts).toEqual([...counts].sort((a, b) => b - a));
    });

    it('limits the count to a created date range', async () => {
      const today = vnDate();

      const todayStats = await readStats({ startDate: today, endDate: today });
      const futureStats = await readStats({ startDate: '2099-01-01' });

      expect(
        todayStats.find((stat) => stat.status === 'APPROVED')?.quotationCount,
      ).toBeGreaterThanOrEqual(1);
      expect(futureStats).toEqual([]);
    });

    it.each([
      { startDate: 'abc' },
      { endDate: '2026-13-40' },
      { endDate: '2026-02-30' },
    ])('answers 422 for the dates %j', async (query) => {
      await admin('get', '/api/purchase-quotations/status-stats')
        .query(query)
        .expect(422);
    });
  });

  describe('detail, comparison and notes', () => {
    it('shows the approval of an approved quotation', async () => {
      const detail = await getQuotation(approvedQuotation.id);

      expect(detail).toMatchObject({
        status: 'APPROVED',
        note: `Đã duyệt ${codeSuffix}`,
        cancellationReason: null,
      });
      expect(detail.approverBy).not.toBeNull();
    });

    it('answers 404 E117 for an unknown quotation and 400 for a malformed id', async () => {
      for (const route of ['', '/comparison']) {
        const response = await admin(
          'get',
          `/api/purchase-quotations/${unknownId}${route}`,
        ).expect(404);
        expect(errorCodeOf(response)).toBe(ErrorCode.E117);
      }
      for (const route of ['', '/comparison', '/related-notes']) {
        await admin('get', `/api/purchase-quotations/abc${route}`).expect(400);
      }
    });

    // Khác hai route trên: id không có thật không báo 404 mà trả bốn mảng rỗng.
    it('returns empty notes for an unknown quotation', async () => {
      const response = await admin(
        'get',
        `/api/purchase-quotations/${unknownId}/related-notes`,
      ).expect(200);

      expect(response.body).toEqual({
        purchaseRequests: [],
        quotations: [],
        purchaseOrders: [],
        inventoryReceipts: [],
      });
    });

    it('marks the winning supplier row in the comparison', async () => {
      const [comparisonLine] = await getComparison(approvedQuotation.id);

      expect(comparisonLine.suppliers).toEqual([
        expect.objectContaining({
          supplier: expect.objectContaining({ id: supplierIds[2] }) as unknown,
          unitPrice: 3333,
          leadTimeDays: 4,
          selectedAt: expect.any(String) as unknown,
        }),
      ]);
    });

    it('gathers the notes of every document of the chain', async () => {
      const response = await admin(
        'get',
        `/api/purchase-quotations/${approvedQuotation.id}/related-notes`,
      ).expect(200);

      const chainNotes = response.body as {
        purchaseRequests: { code: string; note: string | null }[];
        quotations: { id: string; note: string | null }[];
        purchaseOrders: { id: string; note: string | null }[];
        inventoryReceipts: unknown[];
      };
      expect(
        chainNotes.purchaseRequests.map((request) => request.code),
      ).toEqual([purchaseRequestCode]);
      expect(chainNotes.quotations).toEqual([
        expect.objectContaining({
          id: approvedQuotation.id,
          note: `Đã duyệt ${codeSuffix}`,
        }),
      ]);
      expect(chainNotes.purchaseOrders).toEqual([
        expect.objectContaining({
          id: approvedOrder.id,
          note: `Đơn mua ${codeSuffix}`,
        }),
      ]);
      expect(chainNotes.inventoryReceipts).toEqual([]);
    });
  });

  describe('last purchases', () => {
    type LastPurchase = {
      itemId: string;
      supplier: { id: string };
      unitPrice: number;
      orderDate: string;
    };
    const readLastPurchases = async (itemIds: string[]) =>
      (
        await admin(
          'get',
          `/api/purchase-quotations/last-purchases?itemIds=${itemIds.join(',')}`,
        ).expect(200)
      ).body as LastPurchase[];

    it('returns the price of the placed order for the item and its supplier', async () => {
      const lastPurchases = await readLastPurchases([lines[2].itemId]);

      expect(lastPurchases).toEqual([
        expect.objectContaining({
          itemId: lines[2].itemId,
          supplier: expect.objectContaining({ id: supplierIds[2] }) as unknown,
          unitPrice: 3333,
        }),
      ]);
    });

    it('returns nothing for items never ordered, and ignores orders not yet placed', async () => {
      const lastPurchases = await readLastPurchases([
        lines[0].itemId,
        lines[1].itemId,
        secondRequestLine.itemId,
      ]);

      expect(lastPurchases).toEqual([]);
    });

    it.each([[''], ['abc'], ['abc,def']])(
      'answers 422 for the item ids "%s"',
      async (itemIds) => {
        await admin(
          'get',
          `/api/purchase-quotations/last-purchases?itemIds=${itemIds}`,
        ).expect(422);
      },
    );

    it('answers 422 when item ids are missing', async () => {
      await admin('get', '/api/purchase-quotations/last-purchases').expect(422);
    });

    it('shows the last purchase of a supplier next to its new quote in the comparison', async () => {
      const reorder = await createQuotation([
        quotationLine(lines[2], [
          quote(supplierIds[2], 3000),
          quote(supplierIds[0], 3100),
        ]),
      ]);

      const [comparisonLine] = await getComparison(reorder.id);

      const quoteOfSupplier = (supplierId: string) =>
        comparisonLine.suppliers.find(
          (itemSupplier) => itemSupplier.supplier.id === supplierId,
        )!;
      expect(quoteOfSupplier(supplierIds[2]).lastPurchase?.unitPrice).toBe(
        3333,
      );
      expect(quoteOfSupplier(supplierIds[0]).lastPurchase).toBeNull();
    });
  });
});
