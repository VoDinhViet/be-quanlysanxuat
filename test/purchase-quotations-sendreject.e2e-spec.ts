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
describe('Purchase quotations send and reject (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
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
  const send = (quotationId: string) =>
    admin('post', `/api/purchase-quotations/${quotationId}/send`);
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
  });

  afterAll(async () => {
    await app.close();
  });

  describe('sending', () => {
    it('refuses a quotation without a line with 400 E131', async () => {
      // RFQ rỗng không gắn với đề xuất nào nên tìm lại bằng ghi chú riêng trong các RFQ nháp mới nhất.
      const note = nextName('RFQ rỗng ');
      await admin('post', '/api/purchase-quotations')
        .send({ note, items: [] })
        .expect(204);
      const drafts = await admin(
        'get',
        '/api/purchase-quotations?status=DRAFT&limit=50',
      ).expect(200);
      const emptyQuotation = (
        drafts.body as Page<QuotationSummary & { note: string | null }>
      ).data.find((draft) => draft.note === note);

      const response = await send(emptyQuotation!.id).expect(
        HttpStatus.BAD_REQUEST,
      );

      expect(errorCodeOf(response)).toBe(ErrorCode.E131);
    });

    it('refuses an item without supplier with 400 E130', async () => {
      const draft = await createQuotation([quotationLine(lines[0], [])]);

      const response = await send(draft.id).expect(HttpStatus.BAD_REQUEST);

      expect(errorCodeOf(response)).toBe(ErrorCode.E130);
      expect((await getQuotation(draft.id)).status).toBe('DRAFT');
    });

    it('refuses a supplier without unit price with 400 E120', async () => {
      const draft = await createQuotation([
        quotationLine(lines[0], [
          quote(supplierIds[0]),
          { supplierId: supplierIds[1] },
        ]),
      ]);

      const response = await send(draft.id).expect(HttpStatus.BAD_REQUEST);

      expect(errorCodeOf(response)).toBe(ErrorCode.E120);
      expect((await getQuotation(draft.id)).status).toBe('DRAFT');
    });

    it('moves a DRAFT to PENDING_APPROVAL, records the sender, and refuses a second send', async () => {
      const draft = await createQuotation([
        quotationLine(lines[0], [quote(supplierIds[0])]),
      ]);

      await send(draft.id).expect(204);

      const detail = await getQuotation(draft.id);
      expect(detail.status).toBe('PENDING_APPROVAL');
      expect(detail.senderBy).not.toBeNull();
      expect(detail.sentAt).not.toBeNull();
      const again = await send(draft.id).expect(HttpStatus.CONFLICT);
      expect(errorCodeOf(again)).toBe(ErrorCode.E118);
    });

    it('lets only one of two simultaneous sends through', async () => {
      const draft = await createQuotation([
        quotationLine(lines[0], [quote(supplierIds[0])]),
      ]);

      const responses = await Promise.all([send(draft.id), send(draft.id)]);

      expect(responses.map((response) => response.status).sort()).toEqual([
        204, 409,
      ]);
    });
  });

  describe('rejecting', () => {
    it('refuses to reject a quotation that is not pending approval', async () => {
      const draft = await createQuotation([
        quotationLine(lines[0], [quote(supplierIds[0])]),
      ]);

      const response = await admin(
        'post',
        `/api/purchase-quotations/${draft.id}/reject`,
      )
        .send({ reason: 'Giá cao' })
        .expect(HttpStatus.CONFLICT);

      expect(errorCodeOf(response)).toBe(ErrorCode.E118);
    });

    it('requires a reason of at most 1000 characters', async () => {
      const draft = await createQuotation([
        quotationLine(lines[0], [quote(supplierIds[0])]),
      ]);
      await send(draft.id).expect(204);

      for (const body of [{}, { reason: 'x'.repeat(1001) }]) {
        await admin('post', `/api/purchase-quotations/${draft.id}/reject`)
          .send(body)
          .expect(HttpStatus.UNPROCESSABLE_ENTITY);
      }
      expect((await getQuotation(draft.id)).status).toBe('PENDING_APPROVAL');
    });

    it('rejects, then lets the maker edit it back to DRAFT and send it again', async () => {
      const draft = await createQuotation([
        quotationLine(lines[0], [quote(supplierIds[0])]),
      ]);
      await send(draft.id).expect(204);

      await admin('post', `/api/purchase-quotations/${draft.id}/reject`)
        .send({ reason: 'Giá cao' })
        .expect(204);

      const rejected = await getQuotation(draft.id);
      expect(rejected.status).toBe('REJECTED');
      expect(rejected.cancellationReason).toBe('Giá cao');
      const removal = await admin(
        'delete',
        `/api/purchase-quotations/${draft.id}`,
      ).expect(HttpStatus.CONFLICT);
      expect(errorCodeOf(removal)).toBe(ErrorCode.E118);

      await admin('patch', `/api/purchase-quotations/${draft.id}`)
        .send({
          items: [quotationLine(lines[0], [quote(supplierIds[0], 900)])],
        })
        .expect(204);
      expect((await getQuotation(draft.id)).status).toBe('DRAFT');

      await send(draft.id).expect(204);
      const resent = await getQuotation(draft.id);
      expect(resent.status).toBe('PENDING_APPROVAL');
      expect(resent.cancellationReason).toBeNull();
    });

    it('lets a REJECTED quotation be sent again without editing', async () => {
      const draft = await createQuotation([
        quotationLine(lines[0], [quote(supplierIds[0])]),
      ]);
      await send(draft.id).expect(204);
      await admin('post', `/api/purchase-quotations/${draft.id}/reject`)
        .send({ reason: 'Xem lại' })
        .expect(204);

      await send(draft.id).expect(204);

      expect((await getQuotation(draft.id)).status).toBe('PENDING_APPROVAL');
    });
  });
});
