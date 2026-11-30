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
  pagination: { totalRecords: number };
};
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
  }[];
};
const unknownId = '11111111-1111-4111-8111-111111111111';

describe('Purchase quotations permissions (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let readerToken: string;
  let makerToken: string;
  let approverToken: string;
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
  ): Promise<QuotationSummary> => {
    await admin('post', '/api/purchase-quotations')
      .send({ note, items: quotationLines })
      .expect(204);
    const created = await admin(
      'get',
      `/api/purchase-quotations?q=${purchaseRequestCode}&limit=1`,
    ).expect(200);
    return (created.body as Page<QuotationSummary>).data[0];
  };
  const getComparison = async (quotationId: string) =>
    (
      await admin(
        'get',
        `/api/purchase-quotations/${quotationId}/comparison`,
      ).expect(200)
    ).body as ComparisonLine[];
  const send = (quotationId: string) =>
    admin('post', `/api/purchase-quotations/${quotationId}/send`);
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
    const approvedRequest = await createPurchaseRequest(
      ['VA', 'VB', 'VC', 'VD'],
      true,
    );
    purchaseRequestCode = approvedRequest.code;
    lines = approvedRequest.requestLines;
    readerToken = await createTokenWithPermissions(['purchasing:read']);
    makerToken = await createTokenWithPermissions([
      'purchasing:read',
      'purchasing:create',
      'purchasing:update',
      'purchasing:delete',
    ]);
    approverToken = await createTokenWithPermissions(['purchasing:approve']);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('permissions', () => {
    const routes = [
      ['get', '/api/purchase-quotations'],
      ['get', '/api/purchase-quotations/last-purchases?itemIds='],
      ['get', '/api/purchase-quotations/status-stats'],
      ['get', `/api/purchase-quotations/${unknownId}`],
      ['get', `/api/purchase-quotations/${unknownId}/comparison`],
      ['get', `/api/purchase-quotations/${unknownId}/related-notes`],
      ['post', '/api/purchase-quotations'],
      ['patch', `/api/purchase-quotations/${unknownId}`],
      ['delete', `/api/purchase-quotations/${unknownId}`],
      ['post', `/api/purchase-quotations/${unknownId}/send`],
      ['post', `/api/purchase-quotations/${unknownId}/approve`],
      ['post', `/api/purchase-quotations/${unknownId}/reject`],
      ['post', `/api/purchase-quotations/${unknownId}/cancel`],
    ] as const;

    it.each(routes)(
      'answers 401 to %s %s without a token',
      async (method, path) => {
        await request(app.getHttpServer())[method](path).expect(401);
      },
    );

    it.each(routes.filter(([method]) => method !== 'get'))(
      'answers 403 to %s %s for a user who can only read',
      async (method, path) => {
        await authorized(readerToken, method, path).send({}).expect(403);
      },
    );

    it('lets a reader read the list and the detail', async () => {
      await authorized(readerToken, 'get', '/api/purchase-quotations').expect(
        200,
      );
      await authorized(
        readerToken,
        'get',
        '/api/purchase-quotations/status-stats',
      ).expect(200);
    });

    it('lets a maker create, send and delete, but not approve, reject or cancel', async () => {
      await authorized(makerToken, 'post', '/api/purchase-quotations')
        .send({
          items: [quotationLine(lines[0], [quote(supplierIds[0])])],
        })
        .expect(204);
      const [{ id }] = (
        (
          await authorized(
            makerToken,
            'get',
            `/api/purchase-quotations?q=${purchaseRequestCode}&limit=1`,
          ).expect(200)
        ).body as Page<QuotationSummary>
      ).data;
      await authorized(
        makerToken,
        'post',
        `/api/purchase-quotations/${id}/send`,
      ).expect(204);
      for (const route of ['approve', 'reject', 'cancel']) {
        await authorized(
          makerToken,
          'post',
          `/api/purchase-quotations/${id}/${route}`,
        )
          .send({ reason: 'x', selectedSuppliers: [] })
          .expect(403);
      }

      await authorized(
        approverToken,
        'post',
        `/api/purchase-quotations/${id}/reject`,
      )
        .send({ reason: 'Giá cao' })
        .expect(204);
      await authorized(makerToken, 'patch', `/api/purchase-quotations/${id}`)
        .send({ items: [quotationLine(lines[0], [quote(supplierIds[0])])] })
        .expect(204);
      await authorized(
        makerToken,
        'delete',
        `/api/purchase-quotations/${id}`,
      ).expect(204);
    });

    it('lets an approver approve without the read permission', async () => {
      const pending = await createQuotation([
        quotationLine(lines[0], [quote(supplierIds[0])]),
      ]);
      await send(pending.id).expect(204);
      const selection = winnersOf(await getComparison(pending.id), {
        [lines[0].itemId]: supplierIds[0],
      });

      await authorized(
        approverToken,
        'post',
        `/api/purchase-quotations/${pending.id}/approve`,
      )
        .send({ selectedSuppliers: selection })
        .expect(204);
      await authorized(
        approverToken,
        'get',
        `/api/purchase-quotations/${pending.id}`,
      ).expect(403);
    });
  });
});
