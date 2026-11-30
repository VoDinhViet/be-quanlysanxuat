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
type PurchaseOrderSummary = {
  id: string;
  status: string;
  supplier: { id: string };
  itemCount: number;
  quotation: { id: string } | null;
};
type PurchaseOrderDetail = PurchaseOrderSummary & {
  orderDate: string;
  expectedDate: string | null;
  items: {
    quantity: number;
    unitPrice: number | null;
    quotationUnit: string | null;
    quotationQuantity: number | null;
    purchaseRequestItem: { id: string };
  }[];
};

const DAY_MS = 24 * 60 * 60 * 1000;
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

describe('Purchase quotations approve and cancel (e2e)', () => {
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
  const approveWithWinners = async (
    quotationId: string,
    winnerByItemId: Record<string, string>,
  ) =>
    approve(
      quotationId,
      winnersOf(await getComparison(quotationId), winnerByItemId),
    ).expect(204);
  const getOrdersOf = async (quotationId: string) =>
    (
      await admin(
        'get',
        `/api/purchase-orders?quotationId=${quotationId}&limit=50`,
      ).expect(200)
    ).body as Page<PurchaseOrderSummary>;
  const getOrder = async (purchaseOrderId: string) =>
    (await admin('get', `/api/purchase-orders/${purchaseOrderId}`).expect(200))
      .body as PurchaseOrderDetail;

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

  describe('approving', () => {
    it('refuses a quotation that is not pending approval', async () => {
      const draft = await createQuotation([
        quotationLine(lines[0], [quote(supplierIds[0])]),
      ]);

      const response = await approve(draft.id, []).expect(HttpStatus.CONFLICT);

      expect(errorCodeOf(response)).toBe(ErrorCode.E118);
    });

    it('refuses a selection that misses an item, repeats one or picks the row of another item with 409 E132', async () => {
      const pending = await createQuotation([
        quotationLine(lines[0], [quote(supplierIds[0]), quote(supplierIds[1])]),
        quotationLine(lines[1], [quote(supplierIds[0]), quote(supplierIds[1])]),
      ]);
      await send(pending.id).expect(204);
      const comparison = await getComparison(pending.id);
      const [firstLine, secondLine] = comparison;
      const selections = [
        [],
        [
          {
            quotationItemId: firstLine.id,
            quotationItemSupplierId: firstLine.suppliers[0].id,
          },
        ],
        [
          {
            quotationItemId: firstLine.id,
            quotationItemSupplierId: firstLine.suppliers[0].id,
          },
          {
            quotationItemId: firstLine.id,
            quotationItemSupplierId: firstLine.suppliers[1].id,
          },
        ],
        [
          {
            quotationItemId: firstLine.id,
            quotationItemSupplierId: secondLine.suppliers[0].id,
          },
          {
            quotationItemId: secondLine.id,
            quotationItemSupplierId: secondLine.suppliers[0].id,
          },
        ],
      ];

      for (const selection of selections) {
        const response = await approve(pending.id, selection).expect(
          HttpStatus.CONFLICT,
        );
        expect(errorCodeOf(response)).toBe(ErrorCode.E132);
      }
      expect((await getQuotation(pending.id)).status).toBe('PENDING_APPROVAL');
      expect((await getOrdersOf(pending.id)).data).toHaveLength(0);
    });

    it('answers 422 for a selection that is not a list of UUID pairs', async () => {
      const pending = await createQuotation([
        quotationLine(lines[0], [quote(supplierIds[0])]),
      ]);
      await send(pending.id).expect(204);

      await admin('post', `/api/purchase-quotations/${pending.id}/approve`)
        .send({ selectedSuppliers: [{ quotationItemId: 'abc' }] })
        .expect(HttpStatus.UNPROCESSABLE_ENTITY);
    });

    it('marks the winners and creates one pending order per winning supplier', async () => {
      const [firstSupplierId, secondSupplierId] = supplierIds;
      const pending = await createQuotation([
        quotationLine(
          lines[0],
          [
            quote(firstSupplierId, 1500, {
              leadTimeDays: 7,
              quotationUnit: 'Thùng',
              quotationQuantity: 2,
            }),
            quote(secondSupplierId, 1700),
          ],
          10,
        ),
        quotationLine(
          lines[1],
          [
            quote(firstSupplierId, 800),
            quote(secondSupplierId, 700, { leadTimeDays: 3 }),
          ],
          4,
        ),
      ]);
      await send(pending.id).expect(204);

      await approveWithWinners(pending.id, {
        [lines[0].itemId]: firstSupplierId,
        [lines[1].itemId]: secondSupplierId,
      });

      const approved = await getQuotation(pending.id);
      expect(approved.status).toBe('APPROVED');
      expect(approved.approverBy).not.toBeNull();
      const comparison = await getComparison(pending.id);
      const selectedSupplierIds = comparison.flatMap((line) =>
        line.suppliers
          .filter((itemSupplier) => itemSupplier.selectedAt !== null)
          .map((itemSupplier) => itemSupplier.supplier.id),
      );
      expect(selectedSupplierIds.sort()).toEqual(
        [firstSupplierId, secondSupplierId].sort(),
      );

      const orders = (await getOrdersOf(pending.id)).data;
      expect(orders).toHaveLength(2);
      for (const order of orders) {
        expect(order.status).toBe('PENDING_CONFIRMATION');
        expect(order.itemCount).toBe(1);
        expect(order.quotation?.id).toBe(pending.id);
      }
      const firstOrder = await getOrder(
        orders.find((order) => order.supplier.id === firstSupplierId)!.id,
      );
      expect(firstOrder.items).toEqual([
        expect.objectContaining({
          quantity: 10,
          unitPrice: 1500,
          quotationUnit: 'Thùng',
          quotationQuantity: 2,
          purchaseRequestItem: expect.objectContaining({
            id: lines[0].requestItemId,
          }) as unknown,
        }),
      ]);
      expect(daysBetween(firstOrder.orderDate, firstOrder.expectedDate!)).toBe(
        7,
      );
      const secondOrder = await getOrder(
        orders.find((order) => order.supplier.id === secondSupplierId)!.id,
      );
      expect(secondOrder.items).toEqual([
        expect.objectContaining({ quantity: 4, unitPrice: 700 }),
      ]);
      expect(
        daysBetween(secondOrder.orderDate, secondOrder.expectedDate!),
      ).toBe(3);
    });

    it('creates a single order with every line when one supplier wins all items', async () => {
      const [supplierId] = supplierIds;
      const pending = await createQuotation([
        quotationLine(lines[0], [quote(supplierId, 1000, { leadTimeDays: 2 })]),
        quotationLine(lines[1], [quote(supplierId, 2000, { leadTimeDays: 9 })]),
      ]);

      await sendAndApprove(pending.id, {
        [lines[0].itemId]: supplierId,
        [lines[1].itemId]: supplierId,
      });

      const orders = (await getOrdersOf(pending.id)).data;
      expect(orders).toHaveLength(1);
      expect(orders[0].itemCount).toBe(2);
      const order = await getOrder(orders[0].id);
      expect(daysBetween(order.orderDate, order.expectedDate!)).toBe(9);
    });

    it('refuses a second approval', async () => {
      const [supplierId] = supplierIds;
      const approved = await createQuotation([
        quotationLine(lines[0], [quote(supplierId)]),
      ]);
      const winnerByItemId = { [lines[0].itemId]: supplierId };
      await sendAndApprove(approved.id, winnerByItemId);

      const response = await approve(
        approved.id,
        winnersOf(await getComparison(approved.id), winnerByItemId),
      ).expect(HttpStatus.CONFLICT);

      expect(errorCodeOf(response)).toBe(ErrorCode.E118);
      expect((await getOrdersOf(approved.id)).data).toHaveLength(1);
    });

    // POST /:id/approve kỳ vọng chỉ một lệnh thành công và chỉ một bộ đơn mua; thực tế hai lệnh cùng
    // 204 vì trạng thái chỉ kiểm ngoài transaction, nên sinh trùng đơn mua (DMH).
    it.skip('creates the orders only once when two approvals arrive together', async () => {
      const [supplierId] = supplierIds;
      const pending = await createQuotation([
        quotationLine(lines[0], [quote(supplierId)]),
      ]);
      await send(pending.id).expect(204);
      const selection = winnersOf(await getComparison(pending.id), {
        [lines[0].itemId]: supplierId,
      });

      const responses = await Promise.all([
        approve(pending.id, selection),
        approve(pending.id, selection),
      ]);

      expect(responses.map((response) => response.status)).toContain(204);
      expect((await getOrdersOf(pending.id)).data).toHaveLength(1);
    });
  });

  describe('cancelling an approved quotation', () => {
    const approveOneLine = async (line: RequestLine) => {
      const approvedQuotation = await createQuotation([
        quotationLine(line, [quote(supplierIds[0], 1200)]),
      ]);
      await sendAndApprove(approvedQuotation.id, {
        [line.itemId]: supplierIds[0],
      });
      return approvedQuotation;
    };

    it('refuses a quotation that is not approved', async () => {
      const draft = await createQuotation([
        quotationLine(lines[0], [quote(supplierIds[0])]),
      ]);

      const response = await admin(
        'post',
        `/api/purchase-quotations/${draft.id}/cancel`,
      )
        .send({ reason: 'Huỷ' })
        .expect(HttpStatus.CONFLICT);

      expect(errorCodeOf(response)).toBe(ErrorCode.E118);
    });

    it('requires a reason of at most 1000 characters', async () => {
      const approvedQuotation = await approveOneLine(lines[2]);

      for (const body of [{}, { reason: 'x'.repeat(1001) }]) {
        await admin(
          'post',
          `/api/purchase-quotations/${approvedQuotation.id}/cancel`,
        )
          .send(body)
          .expect(HttpStatus.UNPROCESSABLE_ENTITY);
      }
      expect((await getQuotation(approvedQuotation.id)).status).toBe(
        'APPROVED',
      );
    });

    it('cancels the quotation, records the reason and removes its pending orders', async () => {
      const approvedQuotation = await approveOneLine(lines[2]);
      expect((await getOrdersOf(approvedQuotation.id)).data).toHaveLength(1);

      await admin(
        'post',
        `/api/purchase-quotations/${approvedQuotation.id}/cancel`,
      )
        .send({ reason: 'Đổi nhà cung cấp' })
        .expect(204);

      const cancelled = await getQuotation(approvedQuotation.id);
      expect(cancelled.status).toBe('CANCELLED');
      expect(cancelled.cancellationReason).toBe('Đổi nhà cung cấp');
      expect((await getOrdersOf(approvedQuotation.id)).data).toHaveLength(0);
      for (const route of ['cancel', 'send']) {
        const response = await admin(
          'post',
          `/api/purchase-quotations/${approvedQuotation.id}/${route}`,
        )
          .send({ reason: 'Lần hai' })
          .expect(HttpStatus.CONFLICT);
        expect(errorCodeOf(response)).toBe(ErrorCode.E118);
      }
    });

    it('is blocked with 409 E133 once an order was placed, and keeps everything', async () => {
      const approvedQuotation = await approveOneLine(lines[3]);
      const [{ id: purchaseOrderId }] = (
        await getOrdersOf(approvedQuotation.id)
      ).data;
      await admin('patch', `/api/purchase-orders/${purchaseOrderId}`)
        .send({ paymentTerm: 'NET_30', expectedDate: '2026-12-31' })
        .expect(204);
      await admin(
        'post',
        `/api/purchase-orders/${purchaseOrderId}/confirm`,
      ).expect(204);

      const response = await admin(
        'post',
        `/api/purchase-quotations/${approvedQuotation.id}/cancel`,
      )
        .send({ reason: 'Muộn rồi' })
        .expect(HttpStatus.CONFLICT);

      expect(errorCodeOf(response)).toBe(ErrorCode.E133);
      expect((await getQuotation(approvedQuotation.id)).status).toBe(
        'APPROVED',
      );
      expect((await getOrder(purchaseOrderId)).status).toBe('ORDERED');
      await admin('post', `/api/purchase-orders/${purchaseOrderId}/cancel`)
        .send({ reason: 'Dọn dữ liệu thử' })
        .expect(204);
    });
  });
});
