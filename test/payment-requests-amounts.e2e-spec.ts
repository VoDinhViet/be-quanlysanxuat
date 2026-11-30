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
import { ErrorCode } from '../src/constants/error-code.constant';
import {
  PaymentRequestLogAction,
  PaymentRequestStatus,
  PaymentTerm,
} from '../src/database/schemas';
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
type PaymentRequestDetail = {
  id: string;
  code: string;
  status: PaymentRequestStatus;
  purchaseOrder: { id: string; code: string; orderDate: string };
  supplier: { id: string };
  purchaseOrderTotalAmount: number;
  requestedAmount: number;
  advancePaymentAmount: number;
  extraCost: number;
  extraCostNote: string | null;
  dueDate: string;
  subtotal: number;
  vatAmount: number;
  note: string | null;
  supplierInvoiceNo: string | null;
  isUrgent: boolean;
  createdBy: { id: string } | null;
  sentBy: { id: string } | null;
  sentAt: string | null;
  rejectedBy: { id: string } | null;
  rejectionReason: string | null;
  paidBy: { id: string } | null;
  paidAt: string | null;
  cancelledBy: { id: string } | null;
  cancellationReason: string | null;
  items: {
    receivedQty: number;
    receivedQuotationQty: number | null;
    orderedQty: number;
    unitPrice: number;
    lineTotal: number;
  }[];
};
type PaymentRequestLog = {
  action: PaymentRequestLogAction;
  content: string;
  performerBy: { id: string } | null;
  createdAt: string;
};

describe('Payment request amounts (e2e)', () => {
  let app: INestApplication<App>;
  let token: string;
  let adminUserId: string;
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

  const errorCodeOf = (response: { body: unknown }) =>
    (response.body as { errorCode: string }).errorCode;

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

  const getLogs = async (paymentRequestId: string) =>
    (
      (
        await api(
          'get',
          `/api/payment-requests/${paymentRequestId}/logs?limit=50`,
        ).expect(200)
      ).body as Page<PaymentRequestLog>
    ).data;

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
    adminUserId = profile.userId;
    departmentId = profile.departmentId;
    const units = (await api('get', '/api/units').expect(200)).body as {
      id: string;
    }[];
    unitId = units[0].id;
  });

  afterAll(async () => {
    await app.close();
  });

  const addDaysToDate = (isoDate: string, days: number) =>
    new Date(Date.parse(isoDate) + days * 24 * 60 * 60 * 1000).toISOString();

  type LedgerLine = {
    status: string;
    orderedQuantity: number;
    receivedQuantity: number;
  };
  const ledgerLineOf = async (fixture: OrderFixture) =>
    await first<LedgerLine>(`/api/purchase-ledger?itemId=${fixture.itemId}`);

  let generated: OrderFixture;
  let immediate: OrderFixture;
  let net60: OrderFixture;
  let partial: OrderFixture;
  let advance: OrderFixture;
  let extra: OrderFixture;
  let closing: OrderFixture;
  let billed: OrderFixture;
  let rounding: OrderFixture;

  beforeAll(async () => {
    supplierIds = await createSuppliers(9);
    [
      generated,
      immediate,
      net60,
      partial,
      advance,
      extra,
      closing,
      billed,
      rounding,
    ] = await createOrders([
      { unitPrice: 1000, vatPercent: 10, otherCost: 5000 },
      { unitPrice: 1000, paymentTerm: PaymentTerm.IMMEDIATE },
      { unitPrice: 1000, paymentTerm: PaymentTerm.NET_60 },
      { unitPrice: 1000, vatPercent: 10, receiveQuantity: 4 },
      { unitPrice: 1000, vatPercent: 10, otherCost: 5000 },
      { unitPrice: 1000, vatPercent: 10, otherCost: 5000 },
      { unitPrice: 1000, vatPercent: 10, receiveQuantity: 6 },
      {
        unitPrice: 40000,
        quotation: { unit: 'kg', quantity: 2.5 },
        receiveQuotationQuantity: 2,
      },
      { unitPrice: 333, vatPercent: 8 },
    ]);
  }, 240_000);

  describe('generation from a fully received purchase order', () => {
    it('creates a draft with the code, settled amounts and due date', async () => {
      const paymentRequest = await getPaymentRequest(
        generated.paymentRequestId!,
      );

      expect(paymentRequest.code).toMatch(/^YCTT-\d{5}$/);
      expect(paymentRequest.status).toBe(PaymentRequestStatus.DRAFT);
      expect(paymentRequest.purchaseOrder.id).toBe(generated.purchaseOrderId);
      expect(paymentRequest.supplier.id).toBe(generated.supplierId);
      expect(paymentRequest.subtotal).toBe(10000);
      expect(paymentRequest.vatAmount).toBe(1000);
      expect(paymentRequest.requestedAmount).toBe(16000);
      expect(paymentRequest.purchaseOrderTotalAmount).toBe(16000);
      expect(paymentRequest.advancePaymentAmount).toBe(0);
      expect(paymentRequest.extraCost).toBe(0);
      expect(paymentRequest.isUrgent).toBe(false);
      expect(paymentRequest.createdBy).toBeNull();
      expect(paymentRequest.sentBy).toBeNull();
      expect(paymentRequest.dueDate).toBe(
        addDaysToDate(paymentRequest.purchaseOrder.orderDate, 30),
      );
      expect(paymentRequest.items).toEqual([
        expect.objectContaining({
          orderedQty: 10,
          receivedQty: 10,
          unitPrice: 1000,
          lineTotal: 10000,
        }),
      ]);
    });

    it('logs the generation without a performer', async () => {
      const logs = await getLogs(generated.paymentRequestId!);

      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({
        action: PaymentRequestLogAction.CREATED,
        performerBy: null,
      });
      expect(logs[0].content).toContain(generated.purchaseOrderCode);
    });

    it('numbers requests in increasing order', async () => {
      const codeNumber = async (fixture: OrderFixture) =>
        Number(
          (await getPaymentRequest(fixture.paymentRequestId!)).code.slice(
            'YCTT-'.length,
          ),
        );

      expect(await codeNumber(immediate)).toBeGreaterThan(
        await codeNumber(generated),
      );
    });

    it.each([
      ['IMMEDIATE', () => immediate, 0],
      ['NET_60', () => net60, 60],
    ])(
      'sets the due date from the %s payment term',
      async (_term, fixtureOf, days) => {
        const paymentRequest = await getPaymentRequest(
          fixtureOf().paymentRequestId!,
        );

        expect(paymentRequest.dueDate).toBe(
          addDaysToDate(paymentRequest.purchaseOrder.orderDate, days),
        );
      },
    );

    it('creates nothing while the purchase order is only partly received', async () => {
      const response = await api(
        'get',
        `/api/payment-requests?q=${partial.purchaseOrderCode}`,
      ).expect(200);

      expect(partial.paymentRequestId).toBeNull();
      expect((response.body as Page<unknown>).pagination.totalRecords).toBe(0);
    });

    it('shows the order as still receiving in the purchase ledger', async () => {
      expect(await ledgerLineOf(partial)).toMatchObject({
        status: 'RECEIVING',
        orderedQuantity: 10,
        receivedQuantity: 4,
      });
    });

    it('creates the request when the last receipt of the order is posted', async () => {
      await receive(partial, 6);

      const paymentRequestId = await findPaymentRequestId(
        partial.purchaseOrderCode,
      );
      const paymentRequest = await getPaymentRequest(paymentRequestId);

      expect(paymentRequest.status).toBe(PaymentRequestStatus.DRAFT);
      expect(paymentRequest.items[0].receivedQty).toBe(10);
      expect(paymentRequest.requestedAmount).toBe(11000);
      expect(await ledgerLineOf(partial)).toMatchObject({
        status: 'COMPLETED',
        receivedQuantity: 10,
      });
    });
  });

  describe('advance payment from the purchase order', () => {
    const setAdvance = (advancePaymentAmount: number) =>
      api(
        'patch',
        `/api/purchase-orders/${advance.purchaseOrderId}/advance-payment`,
      ).send({
        advancePaymentAmount,
        advancePaymentNote: 'Tạm ứng',
      });

    it('subtracts the advance from the requested amount and keeps the order total', async () => {
      await setAdvance(6000).expect(204);

      const paymentRequest = await getPaymentRequest(advance.paymentRequestId!);
      const [latestLog] = await getLogs(advance.paymentRequestId!);
      expect(paymentRequest.advancePaymentAmount).toBe(6000);
      expect(paymentRequest.requestedAmount).toBe(10000);
      expect(paymentRequest.purchaseOrderTotalAmount).toBe(16000);
      expect(latestLog).toMatchObject({
        action: PaymentRequestLogAction.ADVANCE_PAYMENT_UPDATED,
        performerBy: { id: adminUserId },
      });
    });

    it('keeps an extra cost on top of whatever the advance leaves', async () => {
      await patch(advance.paymentRequestId!, 'extra-cost')
        .send({ extraCost: 500 })
        .expect(204);
      await setAdvance(7000).expect(204);

      const paymentRequest = await getPaymentRequest(advance.paymentRequestId!);
      expect(paymentRequest.requestedAmount).toBe(9500);
      expect(paymentRequest.purchaseOrderTotalAmount).toBe(16000);
    });

    it('refuses an advance above the settled total with 422 and leaves the request alone', async () => {
      const response = await setAdvance(16001).expect(422);

      expect(errorCodeOf(response)).toBe(ErrorCode.E312);
      expect(
        (await getPaymentRequest(advance.paymentRequestId!)).requestedAmount,
      ).toBe(9500);
    });

    it('accepts an advance equal to the total, then refuses a deduction that would go below zero', async () => {
      await setAdvance(16000).expect(204);
      expect(
        (await getPaymentRequest(advance.paymentRequestId!)).requestedAmount,
      ).toBe(500);

      const response = await patch(advance.paymentRequestId!, 'extra-cost')
        .send({ extraCost: -1 })
        .expect(422);

      expect(errorCodeOf(response)).toBe(ErrorCode.E328);
      expect(
        (await getPaymentRequest(advance.paymentRequestId!)).extraCost,
      ).toBe(500);
    });

    it('refuses an advance that would push the requested amount below zero', async () => {
      await setAdvance(0).expect(204);
      await patch(advance.paymentRequestId!, 'extra-cost')
        .send({ extraCost: -16000 })
        .expect(204);

      const response = await setAdvance(1).expect(422);

      expect(errorCodeOf(response)).toBe(ErrorCode.E328);
      expect(
        (await getPaymentRequest(advance.paymentRequestId!))
          .advancePaymentAmount,
      ).toBe(0);
    });

    it('refuses an advance while the accountant is reviewing, with 409 E317', async () => {
      await patch(advance.paymentRequestId!, 'extra-cost').send({}).expect(204);
      await act(advance.paymentRequestId!, 'send').expect(204);

      const response = await setAdvance(1000).expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E317);
      expect(
        (await getPaymentRequest(advance.paymentRequestId!))
          .advancePaymentAmount,
      ).toBe(0);
    });

    it('refuses an advance after payment with 409 E284', async () => {
      await act(advance.paymentRequestId!, 'mark-paid').expect(204);

      const response = await setAdvance(1000).expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E284);
    });
  });

  describe('extra cost', () => {
    it('adds to the requested amount without changing the order total, and logs the reason', async () => {
      await patch(extra.paymentRequestId!, 'extra-cost')
        .send({ extraCost: 2500, extraCostNote: '  Phí bốc dỡ  ' })
        .expect(204);

      const paymentRequest = await getPaymentRequest(extra.paymentRequestId!);
      const [latestLog] = await getLogs(extra.paymentRequestId!);
      expect(paymentRequest.extraCost).toBe(2500);
      expect(paymentRequest.extraCostNote).toBe('Phí bốc dỡ');
      expect(paymentRequest.requestedAmount).toBe(18500);
      expect(paymentRequest.purchaseOrderTotalAmount).toBe(16000);
      expect(latestLog).toMatchObject({
        action: PaymentRequestLogAction.EXTRA_COST_UPDATED,
        performerBy: { id: adminUserId },
      });
      expect(latestLog.content).toContain('Phí bốc dỡ');
    });

    it('shows the same figures in the list', async () => {
      const listed = await first<{
        extraCost: number;
        requestedAmount: number;
        purchaseOrderTotalAmount: number;
      }>(`/api/payment-requests?q=${extra.purchaseOrderCode}`);

      expect(listed).toMatchObject({
        extraCost: 2500,
        requestedAmount: 18500,
        purchaseOrderTotalAmount: 16000,
      });
    });

    it('lowers the requested amount with a negative extra cost', async () => {
      await patch(extra.paymentRequestId!, 'extra-cost')
        .send({ extraCost: -1000 })
        .expect(204);

      const paymentRequest = await getPaymentRequest(extra.paymentRequestId!);
      expect(paymentRequest.requestedAmount).toBe(15000);
      expect(paymentRequest.purchaseOrderTotalAmount).toBe(16000);
    });

    it('treats a whitespace note as no note', async () => {
      await patch(extra.paymentRequestId!, 'extra-cost')
        .send({ extraCost: 100, extraCostNote: '   ' })
        .expect(204);

      expect(
        (await getPaymentRequest(extra.paymentRequestId!)).extraCostNote,
      ).toBeNull();
    });

    it('refuses a deduction that would push the amount below zero, but accepts exactly zero', async () => {
      const refused = await patch(extra.paymentRequestId!, 'extra-cost')
        .send({ extraCost: -16001 })
        .expect(422);
      expect(errorCodeOf(refused)).toBe(ErrorCode.E328);
      expect((await getPaymentRequest(extra.paymentRequestId!)).extraCost).toBe(
        100,
      );

      await patch(extra.paymentRequestId!, 'extra-cost')
        .send({ extraCost: -16000 })
        .expect(204);
      expect(
        (await getPaymentRequest(extra.paymentRequestId!)).requestedAmount,
      ).toBe(0);
    });

    it('resets the extra cost and its note when the body is empty', async () => {
      await patch(extra.paymentRequestId!, 'extra-cost').send({}).expect(204);

      const paymentRequest = await getPaymentRequest(extra.paymentRequestId!);
      expect(paymentRequest.extraCost).toBe(0);
      expect(paymentRequest.extraCostNote).toBeNull();
      expect(paymentRequest.requestedAmount).toBe(16000);
    });
  });

  describe('closing a partly received order early', () => {
    it('creates the request from what was received, with the line cut to that quantity', async () => {
      expect(closing.paymentRequestId).toBeNull();
      expect(await ledgerLineOf(closing)).toMatchObject({
        status: 'RECEIVING',
        orderedQuantity: 10,
        receivedQuantity: 6,
      });

      await api('post', `/api/purchase-orders/${closing.purchaseOrderId}/close`)
        .send({ reason: 'NCC chỉ giao được 6' })
        .expect(204);

      const paymentRequest = await getPaymentRequest(
        await findPaymentRequestId(closing.purchaseOrderCode),
      );
      expect(paymentRequest.status).toBe(PaymentRequestStatus.DRAFT);
      expect(paymentRequest.subtotal).toBe(6000);
      expect(paymentRequest.vatAmount).toBe(600);
      expect(paymentRequest.requestedAmount).toBe(6600);
      expect(paymentRequest.items[0]).toMatchObject({
        orderedQty: 6,
        receivedQty: 6,
        lineTotal: 6000,
      });
      // Sổ mua hàng chỉ coi là xong khi SL đặt đạt SL đề xuất (10), nên đóng sớm ở 6 vẫn còn 4 để đặt lại.
      expect(await ledgerLineOf(closing)).toMatchObject({
        status: 'RECEIVING',
        orderedQuantity: 6,
        receivedQuantity: 6,
      });
    });
  });

  describe('lines priced in the quotation unit', () => {
    it('bills the quotation quantity that was actually received', async () => {
      const paymentRequest = await getPaymentRequest(billed.paymentRequestId!);

      expect(paymentRequest.items[0]).toMatchObject({
        orderedQty: 10,
        receivedQty: 10,
        receivedQuotationQty: 2,
        unitPrice: 40000,
        lineTotal: 80000,
      });
      expect(paymentRequest.subtotal).toBe(80000);
      expect(paymentRequest.requestedAmount).toBe(80000);
    });
  });

  describe('rounding', () => {
    it('keeps the VAT in cents', async () => {
      const paymentRequest = await getPaymentRequest(
        rounding.paymentRequestId!,
      );

      expect(paymentRequest.subtotal).toBe(3330);
      expect(paymentRequest.vatAmount).toBe(266.4);
      expect(paymentRequest.requestedAmount).toBe(3596.4);
    });
  });
});
