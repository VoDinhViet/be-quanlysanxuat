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
  pagination: { totalRecords: number };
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
  }[];
};
const unknownId = '11111111-1111-4111-8111-111111111111';

describe('Purchase quotations create, edit and delete (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let unitId: string;
  let departmentId: string;
  let purchaseRequestId: string;
  let purchaseRequestCode: string;
  let draftPurchaseRequestId: string;
  let supplierIds: string[];
  let lines: RequestLine[];
  let cancelledLine: RequestLine;
  let draftRequestLine: RequestLine;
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
      ['VA', 'VB', 'VC', 'VD', 'VE'],
      true,
    );
    purchaseRequestId = approvedRequest.id;
    purchaseRequestCode = approvedRequest.code;
    [cancelledLine, ...lines] = approvedRequest.requestLines;
    // Đánh dấu "không mua" trước khi có RFQ nào dùng dòng này (có RFQ nháp là bị chặn E299).
    await admin(
      'patch',
      `/api/purchase-requests/${purchaseRequestId}/items/${cancelledLine.requestItemId}/purchasable`,
    )
      .send({ requiresPurchase: false })
      .expect(204);
    const draftRequest = await createPurchaseRequest(['VX'], false);
    draftPurchaseRequestId = draftRequest.id;
    [draftRequestLine] = draftRequest.requestLines;
  });

  afterAll(async () => {
    // Đề xuất nháp là thứ duy nhất xoá được; chứng từ đã duyệt ở lại DB test.
    await admin(
      'delete',
      `/api/purchase-requests/${draftPurchaseRequestId}`,
    ).expect(204);
    await app.close();
  });

  describe('creating and reading', () => {
    it('creates a DRAFT quotation whose lines carry the item, allocations and suppliers', async () => {
      const [firstSupplierId, secondSupplierId] = supplierIds;
      const created = await createQuotation(
        [
          quotationLine(
            lines[0],
            [
              quote(firstSupplierId, 1500, {
                leadTimeDays: 7,
                quotationUnit: 'Thùng',
                quotationQuantity: 2.5,
                note: 'Giá đã gồm vận chuyển',
              }),
              quote(secondSupplierId, 1400),
            ],
            6,
          ),
        ],
        `Hỏi giá ${codeSuffix}`,
      );

      expect(created.code).toMatch(/^RFQ-\d+$/);
      expect(created.status).toBe('DRAFT');
      const detail = await getQuotation(created.id);
      expect(detail).toMatchObject({
        id: created.id,
        code: created.code,
        status: 'DRAFT',
        note: `Hỏi giá ${codeSuffix}`,
        senderBy: null,
        sentAt: null,
      });
      const [comparisonLine] = await getComparison(created.id);
      expect(comparisonLine.item.id).toBe(lines[0].itemId);
      expect(comparisonLine.quantity).toBe(6);
      expect(comparisonLine.allocations).toEqual([
        expect.objectContaining({
          quantity: 6,
          purchaseRequest: expect.objectContaining({
            id: purchaseRequestId,
          }) as unknown,
          purchaseRequestItem: expect.objectContaining({
            id: lines[0].requestItemId,
          }) as unknown,
        }),
      ]);
      const firstSupplier = comparisonLine.suppliers.find(
        (itemSupplier) => itemSupplier.supplier.id === firstSupplierId,
      );
      expect(firstSupplier).toMatchObject({
        unitPrice: 1500,
        leadTimeDays: 7,
        quotationUnit: 'Thùng',
        quotationQuantity: 2.5,
        note: 'Giá đã gồm vận chuyển',
        selectedAt: null,
      });
      expect(comparisonLine.suppliers).toHaveLength(2);
    });
  });

  describe('rejected creations', () => {
    const latestQuotationId = async () =>
      (
        (
          await admin(
            'get',
            `/api/purchase-quotations?q=${purchaseRequestCode}&limit=1`,
          ).expect(200)
        ).body as Page<QuotationSummary>
      ).data[0]?.id;

    it.each([
      [
        '422 E314 for a quoted unit without a quantity',
        () => [
          quotationLine(lines[0], [
            quote(supplierIds[0], 1000, { quotationUnit: 'Thùng' }),
          ]),
        ],
        HttpStatus.UNPROCESSABLE_ENTITY,
        ErrorCode.E314,
      ],
      [
        '404 E019 for a supplier that does not exist',
        () => [quotationLine(lines[0], [quote(unknownId)])],
        HttpStatus.NOT_FOUND,
        ErrorCode.E019,
      ],
      [
        '400 E150 for an item without allocation',
        () => [
          {
            ...quotationLine(lines[0], [quote(supplierIds[0])]),
            allocations: [],
          },
        ],
        HttpStatus.BAD_REQUEST,
        ErrorCode.E150,
      ],
      [
        '409 E128 when one request line is allocated under two items',
        () => [
          quotationLine(lines[0], [quote(supplierIds[0])]),
          {
            ...quotationLine(lines[1], [quote(supplierIds[0])]),
            allocations: [
              { purchaseRequestItemId: lines[0].requestItemId, quantity: 1 },
            ],
          },
        ],
        HttpStatus.CONFLICT,
        ErrorCode.E128,
      ],
      [
        '409 E125 for a request line marked as not to buy',
        () => [quotationLine(cancelledLine, [quote(supplierIds[0])])],
        HttpStatus.CONFLICT,
        ErrorCode.E125,
      ],
      [
        '409 E125 for a line of a request that is not approved',
        () => [quotationLine(draftRequestLine, [quote(supplierIds[0])])],
        HttpStatus.CONFLICT,
        ErrorCode.E125,
      ],
      [
        '409 E149 when the request line belongs to another item',
        () => [
          {
            ...quotationLine(lines[1], [quote(supplierIds[0])]),
            allocations: [
              { purchaseRequestItemId: lines[0].requestItemId, quantity: 1 },
            ],
          },
        ],
        HttpStatus.CONFLICT,
        ErrorCode.E149,
      ],
      [
        '409 E129 when one supplier quotes the same item with two different prices',
        () => [
          quotationLine(lines[0], [quote(supplierIds[0], 1000)]),
          quotationLine(lines[0], [quote(supplierIds[0], 2000)]),
        ],
        HttpStatus.CONFLICT,
        ErrorCode.E129,
      ],
    ] as const)(
      'answers %s and creates nothing',
      async (_, buildLines, status, errorCode) => {
        const quotationIdBefore = await latestQuotationId();

        const response = await admin('post', '/api/purchase-quotations')
          .send({ items: buildLines() })
          .expect(status);

        expect(errorCodeOf(response)).toBe(errorCode);
        expect(await latestQuotationId()).toBe(quotationIdBefore);
      },
    );

    it.each([
      ['a missing items array', { note: 'x' }],
      [
        'an item id that is not a UUID',
        { items: [{ itemId: 'abc', allocations: [], suppliers: [] }] },
      ],
      [
        'an allocation quantity of 0',
        {
          items: [
            {
              itemId: unknownId,
              allocations: [{ purchaseRequestItemId: unknownId, quantity: 0 }],
              suppliers: [],
            },
          ],
        },
      ],
      [
        'a negative unit price',
        {
          items: [
            {
              itemId: unknownId,
              allocations: [{ purchaseRequestItemId: unknownId, quantity: 1 }],
              suppliers: [{ supplierId: unknownId, unitPrice: -1 }],
            },
          ],
        },
      ],
      ['a note over 1000 characters', { note: 'x'.repeat(1001), items: [] }],
    ])('answers 422 for %s', async (_, body) => {
      await admin('post', '/api/purchase-quotations')
        .send(body)
        .expect(HttpStatus.UNPROCESSABLE_ENTITY);
    });
  });

  describe('editing and deleting', () => {
    it('replaces every line and the note of a DRAFT quotation', async () => {
      const draft = await createQuotation(
        [quotationLine(lines[0], [quote(supplierIds[0])])],
        'Ghi chú cũ',
      );

      await admin('patch', `/api/purchase-quotations/${draft.id}`)
        .send({
          note: 'Ghi chú mới',
          items: [quotationLine(lines[1], [quote(supplierIds[1], 2500)], 7)],
        })
        .expect(204);

      expect((await getQuotation(draft.id)).note).toBe('Ghi chú mới');
      const comparison = await getComparison(draft.id);
      expect(comparison).toHaveLength(1);
      expect(comparison[0].item.id).toBe(lines[1].itemId);
      expect(comparison[0].quantity).toBe(7);
      expect(comparison[0].suppliers).toEqual([
        expect.objectContaining({ unitPrice: 2500 }),
      ]);
    });

    it('keeps the note when only the lines are sent', async () => {
      const draft = await createQuotation(
        [quotationLine(lines[0], [quote(supplierIds[0])])],
        'Giữ nguyên',
      );

      await admin('patch', `/api/purchase-quotations/${draft.id}`)
        .send({ items: [quotationLine(lines[1], [quote(supplierIds[0])])] })
        .expect(204);

      expect((await getQuotation(draft.id)).note).toBe('Giữ nguyên');
    });

    it('leaves the old lines untouched when the new ones are refused', async () => {
      const draft = await createQuotation([
        quotationLine(lines[0], [quote(supplierIds[0])]),
      ]);

      const response = await admin(
        'patch',
        `/api/purchase-quotations/${draft.id}`,
      )
        .send({
          items: [quotationLine(cancelledLine, [quote(supplierIds[0])])],
        })
        .expect(HttpStatus.CONFLICT);

      expect(errorCodeOf(response)).toBe(ErrorCode.E125);
      const comparison = await getComparison(draft.id);
      expect(comparison.map((line) => line.item.id)).toEqual([lines[0].itemId]);
    });

    it('answers 404 E117 for an unknown quotation and 400 for a malformed id', async () => {
      const body = { items: [] };

      const missing = await admin(
        'patch',
        `/api/purchase-quotations/${unknownId}`,
      )
        .send(body)
        .expect(404);
      expect(errorCodeOf(missing)).toBe(ErrorCode.E117);
      await admin('delete', `/api/purchase-quotations/${unknownId}`).expect(
        404,
      );
      await admin('patch', '/api/purchase-quotations/not-a-uuid')
        .send(body)
        .expect(400);
      await admin('delete', '/api/purchase-quotations/not-a-uuid').expect(400);
    });

    it('deletes a DRAFT quotation with its lines', async () => {
      const draft = await createQuotation([
        quotationLine(lines[0], [quote(supplierIds[0])]),
      ]);

      await admin('delete', `/api/purchase-quotations/${draft.id}`).expect(204);

      const response = await admin(
        'get',
        `/api/purchase-quotations/${draft.id}`,
      ).expect(404);
      expect(errorCodeOf(response)).toBe(ErrorCode.E117);
      await admin(
        'get',
        `/api/purchase-quotations/${draft.id}/comparison`,
      ).expect(404);
    });

    it('refuses to edit or delete a quotation once it was sent or approved', async () => {
      const sent = await createQuotation([
        quotationLine(lines[0], [quote(supplierIds[0])]),
      ]);
      await send(sent.id).expect(204);
      const approved = await createQuotation([
        quotationLine(lines[1], [quote(supplierIds[0])]),
      ]);
      await sendAndApprove(approved.id, {
        [lines[1].itemId]: supplierIds[0],
      });

      for (const quotation of [sent, approved]) {
        const edit = await admin(
          'patch',
          `/api/purchase-quotations/${quotation.id}`,
        )
          .send({ items: [] })
          .expect(HttpStatus.CONFLICT);
        const removal = await admin(
          'delete',
          `/api/purchase-quotations/${quotation.id}`,
        ).expect(HttpStatus.CONFLICT);
        expect(errorCodeOf(edit)).toBe(ErrorCode.E118);
        expect(errorCodeOf(removal)).toBe(ErrorCode.E118);
      }
      expect((await getQuotation(sent.id)).status).toBe('PENDING_APPROVAL');
      expect((await getQuotation(approved.id)).status).toBe('APPROVED');
    });
  });
});
