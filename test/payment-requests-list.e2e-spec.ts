import {
  HttpStatus,
  INestApplication,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { Workbook } from 'exceljs';
import request from 'supertest';
import { App } from 'supertest/types';
import { PaymentRequestStatus, PaymentTerm } from '../src/database/schemas';
import { AppModule } from './../src/app.module';
import { GlobalExceptionFilter } from './../src/filters/global-exception.filter';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

// Tệp tải lên chỉ là chữ ký PNG nên bộ nhận diện định dạng (ESM) được thay bằng bản giả.
jest.mock('../src/api/files/util/file-type', () => ({
  detectFileType: () => Promise.resolve({ mime: 'image/png', ext: 'png' }),
}));

type OrderSpec = {
  unitPrice: number;
  quantity?: number;
  paymentTerm?: PaymentTerm;
  vatPercent?: number;
  otherCost?: number;
  // Chỉ số NCC trong `supplierIds`; mặc định theo thứ tự spec. Một lần dựng không dùng trùng NCC.
  supplierIndex?: number;
  // Dòng PO báo giá theo ĐVBG khác đơn vị chính.
  quotation?: { unit: string; quantity: number };
  // SL nhập kho; bỏ trống là nhập đủ, 0 là chưa nhập.
  receiveQuantity?: number;
  receiveQuotationQuantity?: number;
};
type OrderFixture = {
  purchaseOrderId: string;
  purchaseOrderCode: string;
  purchaseOrderItemId: string;
  itemId: string;
  supplierId: string;
  paymentRequestId: string | null;
};
type Page<TRecord> = {
  data: TRecord[];
  pagination: { totalRecords: number };
};
type PaymentRequestDetail = { code: string };

describe('Payment requests list, export and summaries (e2e)', () => {
  let app: INestApplication<App>;
  let token: string;
  let departmentId: string;
  let unitId: string;
  let supplierIds: string[];
  const codeSuffix = Date.now().toString(36).toUpperCase();
  let counter = 0;

  const api = (
    method: 'get' | 'post' | 'patch',
    path: string,
    bearer = token,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${bearer}`);

  const nextCode = (prefix: string) => `${prefix}${codeSuffix}${++counter}`;

  const first = async <TRecord>(path: string) =>
    ((await api('get', path).expect(200)).body as Page<TRecord>).data[0];

  const createSuppliers = async (count: number) => {
    const created: string[] = [];
    for (let index = 0; index < count; index++) {
      const code = nextCode('PRS');
      const response = await api('post', '/api/suppliers')
        .send({ code, name: `NCC ${code}`, type: 'COMPANY', address: 'HCM' })
        .expect(201);
      created.push((response.body as { id: string }).id);
    }
    return created;
  };

  const receive = async (
    fixture: OrderFixture,
    quantity: number,
    quotationQuantity?: number,
  ) => {
    const created = await api('post', '/api/inventory-receipts')
      .send({
        receiptType: 'PURCHASE',
        receiptDate: new Date().toISOString().slice(0, 10),
        supplierId: fixture.supplierId,
        items: [
          {
            itemId: fixture.itemId,
            quantity,
            quotationQuantity,
            purchaseOrderItemId: fixture.purchaseOrderItemId,
          },
        ],
      })
      .expect(201);
    const { id: receiptId } = created.body as { id: string };
    await api('post', `/api/inventory-receipts/${receiptId}/confirm`).expect(
      204,
    );
    await api('post', `/api/inventory-receipts/${receiptId}/post`).expect(204);
  };

  const findPaymentRequestId = async (purchaseOrderCode: string) =>
    (
      await first<{ id: string }>(
        `/api/payment-requests?q=${purchaseOrderCode}`,
      )
    )?.id ?? null;

  // Dựng chuỗi ĐXMH -> RFQ -> PO -> phiếu nhập đã ghi sổ qua API; mỗi spec ra một PO (một NCC).
  const createOrders = async (specs: OrderSpec[]): Promise<OrderFixture[]> => {
    const itemCodes = specs.map(() => nextCode('PRI'));
    for (const code of itemCodes) {
      await api('post', '/api/items')
        .send({ code, name: `Vật tư ${code}`, unitId, type: 'DIRECT' })
        .expect(204);
    }
    const itemIds = await Promise.all(
      itemCodes.map(
        async (code) =>
          (await first<{ id: string }>(`/api/items?q=${code}`)).id,
      ),
    );
    const supplierIdOf = (index: number) =>
      supplierIds[specs[index].supplierIndex ?? index];

    await api('post', '/api/purchase-requests')
      .send({
        neededDate: '2026-12-31',
        departmentId,
        note: `E2E payment requests ${codeSuffix}`,
        items: specs.map((spec, index) => ({
          itemId: itemIds[index],
          quantity: spec.quantity ?? 10,
        })),
      })
      .expect(204);
    const { id: purchaseRequestId } = await first<{ id: string }>(
      `/api/purchase-requests?q=${itemCodes[0]}`,
    );
    await api(
      'post',
      `/api/purchase-requests/${purchaseRequestId}/send`,
    ).expect(204);
    await api(
      'post',
      `/api/purchase-requests/${purchaseRequestId}/approve`,
    ).expect(204);
    const purchaseRequest = (
      await api('get', `/api/purchase-requests/${purchaseRequestId}`).expect(
        200,
      )
    ).body as { items: { id: string; item: { id: string } }[] };
    const requestItemIdByItemId = new Map(
      purchaseRequest.items.map((line) => [line.item.id, line.id]),
    );

    await api('post', '/api/purchase-quotations')
      .send({
        items: specs.map((spec, index) => ({
          itemId: itemIds[index],
          allocations: [
            {
              purchaseRequestItemId: requestItemIdByItemId.get(itemIds[index]),
              quantity: spec.quantity ?? 10,
            },
          ],
          suppliers: [
            {
              supplierId: supplierIdOf(index),
              unitPrice: spec.unitPrice,
              quotationUnit: spec.quotation?.unit,
              quotationQuantity: spec.quotation?.quantity,
            },
          ],
        })),
      })
      .expect(204);
    const { id: quotationId } = await first<{ id: string }>(
      `/api/purchase-quotations?q=${itemCodes[0]}`,
    );
    await api('post', `/api/purchase-quotations/${quotationId}/send`).expect(
      204,
    );
    const comparison = (
      await api(
        'get',
        `/api/purchase-quotations/${quotationId}/comparison`,
      ).expect(200)
    ).body as { id: string; suppliers: { id: string }[] }[];
    await api('post', `/api/purchase-quotations/${quotationId}/approve`)
      .send({
        selectedSuppliers: comparison.map((line) => ({
          quotationItemId: line.id,
          quotationItemSupplierId: line.suppliers[0].id,
        })),
      })
      .expect(204);

    const purchaseOrders = (
      await api(
        'get',
        `/api/purchase-orders?quotationId=${quotationId}&limit=50`,
      ).expect(200)
    ).body as Page<{ id: string; code: string; supplier: { id: string } }>;
    const fixtures: OrderFixture[] = [];
    for (const [index, spec] of specs.entries()) {
      const purchaseOrder = purchaseOrders.data.find(
        (candidate) => candidate.supplier.id === supplierIdOf(index),
      )!;
      const detail = (
        await api('get', `/api/purchase-orders/${purchaseOrder.id}`).expect(200)
      ).body as { items: { id: string }[] };
      await api('patch', `/api/purchase-orders/${purchaseOrder.id}`)
        .send({
          expectedDate: '2026-12-31',
          paymentTerm: spec.paymentTerm ?? PaymentTerm.NET_30,
          vatPercent: spec.vatPercent ?? 0,
          otherCost: spec.otherCost ?? 0,
        })
        .expect(204);
      await api(
        'post',
        `/api/purchase-orders/${purchaseOrder.id}/confirm`,
      ).expect(204);

      const fixture: OrderFixture = {
        purchaseOrderId: purchaseOrder.id,
        purchaseOrderCode: purchaseOrder.code,
        purchaseOrderItemId: detail.items[0].id,
        itemId: itemIds[index],
        supplierId: supplierIdOf(index),
        paymentRequestId: null,
      };
      const receiveQuantity = spec.receiveQuantity ?? spec.quantity ?? 10;
      if (receiveQuantity > 0) {
        await receive(fixture, receiveQuantity, spec.receiveQuotationQuantity);
        fixture.paymentRequestId = await findPaymentRequestId(
          fixture.purchaseOrderCode,
        );
      }
      fixtures.push(fixture);
    }
    return fixtures;
  };

  const getPaymentRequest = async (paymentRequestId: string) =>
    (await api('get', `/api/payment-requests/${paymentRequestId}`).expect(200))
      .body as PaymentRequestDetail;

  const act = (paymentRequestId: string, action: string) =>
    api('post', `/api/payment-requests/${paymentRequestId}/${action}`);

  const patch = (paymentRequestId: string, field: string) =>
    api('patch', `/api/payment-requests/${paymentRequestId}/${field}`);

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
    token = (login.body as { accessToken: string }).accessToken;
    const profile = (await api('get', '/api/users/me').expect(200)).body as {
      userId: string;
      departmentId: string;
    };
    departmentId = profile.departmentId;
    const units = (await api('get', '/api/units').expect(200)).body as {
      id: string;
    }[];
    unitId = units[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  type ListedPaymentRequest = {
    id: string;
    code: string;
    status: PaymentRequestStatus;
    purchaseOrder: { code: string };
    supplier: { id: string };
    purchaseOrderTotalAmount: number;
    requestedAmount: number;
    supplierInvoiceNo: string | null;
    isUrgent: boolean;
    createdAt: string;
  };

  // [chỉ số NCC, đơn giá]: 10 đơn vị mỗi PO nên tiền = 10 x đơn giá, không VAT.
  let draftUrgent: OrderFixture;
  let pending: OrderFixture;
  let paid: OrderFixture;
  let cancelled: OrderFixture;
  let rejected: OrderFixture;
  let firstSupplierId: string;
  let firstSupplier: { code: string; name: string };
  let secondSupplierId: string;
  let invoiceNo: string;

  const today = new Date(Date.now() + 7 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  const dayShift = (days: number) =>
    new Date(Date.parse(today) + days * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

  const list = async (query: string) =>
    (await api('get', `/api/payment-requests?${query}`).expect(200))
      .body as Page<ListedPaymentRequest>;

  const idsOf = (page: Page<ListedPaymentRequest>) =>
    page.data.map((paymentRequest) => paymentRequest.id);

  const readExport = async (query = '') => {
    const response = await api('get', `/api/payment-requests/export?${query}`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const workbook = new Workbook();
    await workbook.xlsx.load(response.body as ArrayBuffer);
    const [header, ...records] = workbook.worksheets[0]
      .getSheetValues()
      .slice(1)
      .map((rowValues) => (rowValues as unknown[]).slice(1));
    return { response, header, records };
  };

  beforeAll(async () => {
    supplierIds = await createSuppliers(2);
    [firstSupplierId, secondSupplierId] = supplierIds;
    firstSupplier = (
      await api('get', `/api/suppliers/${firstSupplierId}`).expect(200)
    ).body as { code: string; name: string };
    invoiceNo = `HD${codeSuffix}`;

    const [firstOrder, secondOrder] = await createOrders([
      { unitPrice: 1000, supplierIndex: 0 },
      { unitPrice: 2000, supplierIndex: 1 },
    ]);
    const [thirdOrder, fourthOrder] = await createOrders([
      { unitPrice: 1500, supplierIndex: 0 },
      { unitPrice: 2500, supplierIndex: 1 },
    ]);
    [rejected] = await createOrders([{ unitPrice: 3000, supplierIndex: 0 }]);
    draftUrgent = firstOrder;
    pending = secondOrder;
    paid = thirdOrder;
    cancelled = fourthOrder;

    await patch(draftUrgent.paymentRequestId!, 'urgency')
      .send({ isUrgent: true })
      .expect(204);
    await patch(draftUrgent.paymentRequestId!, 'note')
      .send({ note: 'Ghi chú của YCTT' })
      .expect(204);
    await act(pending.paymentRequestId!, 'send').expect(204);
    await patch(paid.paymentRequestId!, 'invoice')
      .send({ supplierInvoiceNo: invoiceNo })
      .expect(204);
    await act(paid.paymentRequestId!, 'send').expect(204);
    await act(paid.paymentRequestId!, 'mark-paid').expect(204);
    await act(cancelled.paymentRequestId!, 'cancel')
      .send({ reason: 'Hủy để thử lọc' })
      .expect(204);
    await act(rejected.paymentRequestId!, 'send').expect(204);
    await act(rejected.paymentRequestId!, 'reject')
      .send({ reason: 'Sai số tiền' })
      .expect(204);
  }, 240_000);

  describe('list', () => {
    it('returns the joined fields of a request', async () => {
      const page = await list(
        `supplierId=${firstSupplierId}&q=${paid.purchaseOrderCode}`,
      );

      expect(page.data).toHaveLength(1);
      expect(page.data[0]).toMatchObject({
        id: paid.paymentRequestId,
        status: PaymentRequestStatus.PAID,
        purchaseOrder: { code: paid.purchaseOrderCode },
        supplier: { id: firstSupplierId },
        purchaseOrderTotalAmount: 15000,
        requestedAmount: 15000,
        supplierInvoiceNo: invoiceNo,
        isUrgent: false,
      });
    });

    it('filters by supplier and lists the newest first, whatever the order parameter says', async () => {
      const ascending = await list(`supplierId=${firstSupplierId}&order=ASC`);
      const descending = await list(`supplierId=${firstSupplierId}&order=DESC`);

      expect(idsOf(ascending)).toEqual([
        rejected.paymentRequestId,
        paid.paymentRequestId,
        draftUrgent.paymentRequestId,
      ]);
      expect(idsOf(descending)).toEqual(idsOf(ascending));
      expect(ascending.pagination.totalRecords).toBe(3);
      expect(idsOf(await list(`supplierId=${secondSupplierId}`))).toEqual([
        cancelled.paymentRequestId,
        pending.paymentRequestId,
      ]);
    });

    it('pages with the right total', async () => {
      const firstPage = await list(
        `supplierId=${firstSupplierId}&limit=2&page=1`,
      );
      const secondPage = await list(
        `supplierId=${firstSupplierId}&limit=2&page=2`,
      );

      expect(firstPage.data).toHaveLength(2);
      expect(secondPage.data).toHaveLength(1);
      expect(firstPage.pagination).toMatchObject({
        totalRecords: 3,
        totalPages: 2,
        currentPage: 1,
      });
      expect(idsOf(secondPage)).toEqual([draftUrgent.paymentRequestId]);
    });

    it('returns an empty page past the last one', async () => {
      const page = await list(`supplierId=${firstSupplierId}&limit=2&page=5`);

      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBe(3);
    });

    it('searches the request code, the purchase order code and the invoice number', async () => {
      const code = (await getPaymentRequest(pending.paymentRequestId!)).code;

      expect(
        idsOf(
          await list(`supplierId=${secondSupplierId}&q=${code.toLowerCase()}`),
        ),
      ).toEqual([pending.paymentRequestId]);
      expect(
        idsOf(
          await list(
            `supplierId=${secondSupplierId}&q=${cancelled.purchaseOrderCode}`,
          ),
        ),
      ).toEqual([cancelled.paymentRequestId]);
      expect(
        idsOf(
          await list(
            `supplierId=${firstSupplierId}&q=${invoiceNo.toLowerCase()}`,
          ),
        ),
      ).toEqual([paid.paymentRequestId]);
      expect(
        (await list(`supplierId=${firstSupplierId}&q=khong-co-ma-nay`)).data,
      ).toEqual([]);
    });

    it('filters by a part of the purchase order code', async () => {
      const page = await list(
        `supplierId=${secondSupplierId}&poCode=${pending.purchaseOrderCode}`,
      );

      expect(idsOf(page)).toEqual([pending.paymentRequestId]);
    });

    it.each([
      [PaymentRequestStatus.DRAFT, () => draftUrgent, 'first'],
      [PaymentRequestStatus.PENDING, () => pending, 'second'],
      [PaymentRequestStatus.PAID, () => paid, 'first'],
      [PaymentRequestStatus.CANCELLED, () => cancelled, 'second'],
      [PaymentRequestStatus.REJECTED, () => rejected, 'first'],
    ])('filters by the %s status', async (status, fixtureOf, supplier) => {
      const supplierId =
        supplier === 'first' ? firstSupplierId : secondSupplierId;

      const page = await list(`supplierId=${supplierId}&status=${status}`);

      expect(idsOf(page)).toEqual([fixtureOf().paymentRequestId]);
    });

    it('filters by urgency', async () => {
      expect(
        idsOf(await list(`supplierId=${firstSupplierId}&isUrgent=true`)),
      ).toEqual([draftUrgent.paymentRequestId]);
      expect(
        idsOf(await list(`supplierId=${firstSupplierId}&isUrgent=false`)),
      ).toEqual([rejected.paymentRequestId, paid.paymentRequestId]);
    });

    it('filters by the creation date in Vietnam time, both ends included', async () => {
      const count = async (range: string) =>
        (await list(`supplierId=${firstSupplierId}&${range}`)).pagination
          .totalRecords;

      expect(await count(`startDate=${today}&endDate=${today}`)).toBe(3);
      expect(await count(`startDate=${dayShift(1)}`)).toBe(0);
      expect(await count(`endDate=${dayShift(-1)}`)).toBe(0);
    });

    it('combines the filters', async () => {
      const page = await list(
        `supplierId=${firstSupplierId}&status=PAID&q=${invoiceNo}&isUrgent=false`,
      );

      expect(idsOf(page)).toEqual([paid.paymentRequestId]);
    });

    it.each([
      'status=BOGUS',
      'supplierId=not-a-uuid',
      'isUrgent=maybe',
      'startDate=not-a-date',
      'limit=0',
      'page=0',
    ])('rejects %s with 422', async (query) => {
      await api('get', `/api/payment-requests?${query}`).expect(422);
    });
  });

  describe('export', () => {
    it('writes the header and one row per request of the filter, newest first', async () => {
      const { response, header, records } = await readExport(
        `supplierId=${firstSupplierId}`,
      );

      expect(response.headers['content-type']).toContain('spreadsheetml');
      expect(response.headers['content-disposition']).toMatch(
        /filename="yeu-cau-thanh-toan-.+\.xlsx"/,
      );
      expect(header).toEqual([
        'Mã YCTT',
        'Mã PO',
        'Nhà cung cấp',
        'Mã NCC',
        'Số hóa đơn',
        'Giá trị thanh toán',
        'Chi phí phát sinh',
        'Lý do phát sinh',
        'Hạn thanh toán',
        'Mức độ',
        'Trạng thái',
        'Ngày đã thanh toán',
        'Lý do huỷ',
        'Ghi chú',
        'Người tạo',
        'Ngày tạo',
      ]);
      expect(records.map((record) => record[1])).toEqual([
        rejected.purchaseOrderCode,
        paid.purchaseOrderCode,
        draftUrgent.purchaseOrderCode,
      ]);
    });

    it('writes the amounts, labels and dates of a paid request', async () => {
      const { records } = await readExport(
        `supplierId=${firstSupplierId}&status=PAID`,
      );

      expect(records).toHaveLength(1);
      const [record] = records;
      expect(record.slice(1, 6)).toEqual([
        paid.purchaseOrderCode,
        firstSupplier.name,
        firstSupplier.code,
        invoiceNo,
        15000,
      ]);
      expect(record[9]).toBe('Bình thường');
      expect(record[10]).toBe('Đã thanh toán');
      expect(String(record[11])).toMatch(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    });

    it('writes the urgency, the note of the request and the reason of a cancellation', async () => {
      const urgent = await readExport(
        `supplierId=${firstSupplierId}&isUrgent=true`,
      );
      const cancelledExport = await readExport(
        `supplierId=${secondSupplierId}&status=CANCELLED`,
      );

      expect(urgent.records).toHaveLength(1);
      expect(urgent.records[0][9]).toBe('Gấp');
      expect(urgent.records[0][13]).toBe('Ghi chú của YCTT');
      expect(cancelledExport.records[0][10]).toBe('Đã hủy');
      expect(cancelledExport.records[0][12]).toBe('Hủy để thử lọc');
    });

    it('applies the same filters as the list, without paging', async () => {
      const filters = [
        `supplierId=${firstSupplierId}&status=REJECTED`,
        `supplierId=${secondSupplierId}&q=${pending.purchaseOrderCode}`,
        `supplierId=${firstSupplierId}&poCode=${paid.purchaseOrderCode}`,
        `supplierId=${firstSupplierId}&isUrgent=false`,
        `supplierId=${firstSupplierId}&startDate=${today}&endDate=${today}`,
      ];

      for (const filter of filters) {
        const { records } = await readExport(filter);
        expect(records).toHaveLength(
          (await list(filter)).pagination.totalRecords,
        );
      }
    });

    it('writes only the header when nothing matches', async () => {
      const { records } = await readExport(
        `supplierId=${firstSupplierId}&endDate=${dayShift(-1)}`,
      );

      expect(records).toEqual([]);
    });

    it.each(['status=BOGUS', 'supplierId=not-a-uuid', 'startDate=not-a-date'])(
      'rejects %s with 422',
      async (query) => {
        await api('get', `/api/payment-requests/export?${query}`).expect(422);
      },
    );
  });

  describe('overdue and value summaries', () => {
    type Overdue = {
      code: string;
      dueDate: string;
      daysOverdue: number;
    };
    type ValueSummary = {
      status: string;
      requestCount: number;
      totalValue: number;
    };

    it('lists only open requests past their due date, the most overdue first', async () => {
      const response = await api(
        'get',
        '/api/payment-requests/overdue?limit=50',
      ).expect(200);

      const overdue = response.body as Overdue[];
      expect(overdue.length).toBeLessThanOrEqual(50);
      for (const paymentRequest of overdue) {
        expect(paymentRequest.daysOverdue).toBeGreaterThan(0);
        expect(paymentRequest.dueDate < today).toBe(true);
      }
      expect(overdue.map((paymentRequest) => paymentRequest.dueDate)).toEqual(
        overdue.map((paymentRequest) => paymentRequest.dueDate).sort(),
      );
    });

    it('does not list requests whose due date is still ahead', async () => {
      const response = await api(
        'get',
        '/api/payment-requests/overdue?limit=50',
      ).expect(200);

      const codes = (response.body as Overdue[]).map(
        (paymentRequest) => paymentRequest.code,
      );
      expect(codes).not.toContain(
        (await getPaymentRequest(draftUrgent.paymentRequestId!)).code,
      );
    });

    it('caps the number of requests with limit', async () => {
      const response = await api(
        'get',
        '/api/payment-requests/overdue?limit=1',
      ).expect(200);

      expect((response.body as Overdue[]).length).toBeLessThanOrEqual(1);
    });

    it.each(['limit=0', 'limit=51', 'limit=abc'])(
      'rejects overdue %s with 422',
      async (query) => {
        await api('get', `/api/payment-requests/overdue?${query}`).expect(422);
      },
    );

    it('counts and sums the requested amount per status for the day', async () => {
      const response = await api(
        'get',
        `/api/payment-requests/value-summary?startDate=${today}&endDate=${today}`,
      ).expect(200);

      const summaries = response.body as ValueSummary[];
      const summaryOf = (status: string) =>
        summaries.find((summary) => summary.status === status)!;
      // Dữ liệu của agent khác cùng ngày có thể cộng thêm nên chỉ so cận dưới.
      expect(summaryOf('DRAFT').totalValue).toBeGreaterThanOrEqual(10000);
      expect(summaryOf('PENDING').totalValue).toBeGreaterThanOrEqual(20000);
      expect(summaryOf('PAID').totalValue).toBeGreaterThanOrEqual(15000);
      expect(summaryOf('CANCELLED').totalValue).toBeGreaterThanOrEqual(25000);
      expect(summaryOf('REJECTED').totalValue).toBeGreaterThanOrEqual(30000);
      for (const summary of summaries) {
        expect(summary.requestCount).toBeGreaterThanOrEqual(1);
      }
      expect(summaries.map((summary) => summary.totalValue)).toEqual(
        summaries.map((summary) => summary.totalValue).sort((a, b) => b - a),
      );
    });

    it('keeps only the requested status', async () => {
      const response = await api(
        'get',
        `/api/payment-requests/value-summary?status=PAID&startDate=${today}&endDate=${today}`,
      ).expect(200);

      expect(response.body as ValueSummary[]).toEqual([
        expect.objectContaining({ status: 'PAID' }),
      ]);
    });

    it('returns nothing for a day without requests', async () => {
      const response = await api(
        'get',
        `/api/payment-requests/value-summary?startDate=${dayShift(1)}`,
      ).expect(200);

      expect(response.body).toEqual([]);
    });

    it.each([
      'status=BOGUS',
      'startDate=2026-2-3',
      'startDate=2026-02-30',
      'startDate=2026-12-02&endDate=2026-12-01',
    ])('rejects value-summary %s with 422', async (query) => {
      await api('get', `/api/payment-requests/value-summary?${query}`).expect(
        422,
      );
    });
  });
});
