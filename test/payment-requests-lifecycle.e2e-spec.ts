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

describe('Payment requests lifecycle (e2e)', () => {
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

  let flow: OrderFixture;
  let cancelFlow: OrderFixture;
  let race: OrderFixture;

  beforeAll(async () => {
    supplierIds = await createSuppliers(3);
    [flow, cancelFlow, race] = await createOrders([
      { unitPrice: 2000 },
      { unitPrice: 2000 },
      { unitPrice: 2000 },
    ]);
  }, 180_000);

  describe('status flow of one request', () => {
    it('refuses to mark a draft paid or to reject it, leaving no log', async () => {
      const markPaid = await act(flow.paymentRequestId!, 'mark-paid').expect(
        409,
      );
      const reject = await act(flow.paymentRequestId!, 'reject')
        .send({ reason: 'Chưa gửi' })
        .expect(409);

      expect(errorCodeOf(markPaid)).toBe(ErrorCode.E158);
      expect(errorCodeOf(reject)).toBe(ErrorCode.E158);
      expect((await getPaymentRequest(flow.paymentRequestId!)).status).toBe(
        PaymentRequestStatus.DRAFT,
      );
      expect(await getLogs(flow.paymentRequestId!)).toHaveLength(1);
    });

    it('sends a draft to the accountant', async () => {
      await act(flow.paymentRequestId!, 'send').expect(204);

      const paymentRequest = await getPaymentRequest(flow.paymentRequestId!);
      const [latestLog] = await getLogs(flow.paymentRequestId!);
      expect(paymentRequest.status).toBe(PaymentRequestStatus.PENDING);
      expect(paymentRequest.sentBy?.id).toBe(adminUserId);
      expect(paymentRequest.sentAt).not.toBeNull();
      expect(latestLog).toMatchObject({
        action: PaymentRequestLogAction.SENT,
        performerBy: { id: adminUserId },
      });
    });

    it.each([
      ['send', 'post', 'send', undefined],
      ['recreate', 'post', 'recreate', undefined],
      ['extra-cost', 'patch', 'extra-cost', { extraCost: 100 }],
    ] as const)(
      'refuses %s while the request waits for the accountant',
      async (_name, method, path, body) => {
        const response = await api(
          method,
          `/api/payment-requests/${flow.paymentRequestId!}/${path}`,
        )
          .send(body)
          .expect(409);

        expect(errorCodeOf(response)).toBe(ErrorCode.E158);
      },
    );

    it('rejects a pending request with a trimmed reason', async () => {
      await act(flow.paymentRequestId!, 'reject')
        .send({ reason: '  Thiếu hóa đơn gốc  ' })
        .expect(204);

      const paymentRequest = await getPaymentRequest(flow.paymentRequestId!);
      const [latestLog] = await getLogs(flow.paymentRequestId!);
      expect(paymentRequest.status).toBe(PaymentRequestStatus.REJECTED);
      expect(paymentRequest.rejectionReason).toBe('Thiếu hóa đơn gốc');
      expect(paymentRequest.rejectedBy?.id).toBe(adminUserId);
      expect(latestLog.action).toBe(PaymentRequestLogAction.REJECTED);
      expect(latestLog.content).toContain('Thiếu hóa đơn gốc');
    });

    it('lets the buyer fix the extra cost after a rejection and send again', async () => {
      await patch(flow.paymentRequestId!, 'extra-cost')
        .send({ extraCost: 1500, extraCostNote: 'Phí bốc dỡ' })
        .expect(204);
      await act(flow.paymentRequestId!, 'send').expect(204);

      const paymentRequest = await getPaymentRequest(flow.paymentRequestId!);
      expect(paymentRequest.status).toBe(PaymentRequestStatus.PENDING);
      expect(paymentRequest.requestedAmount).toBe(21500);
    });

    it('marks a pending request paid and records who and when', async () => {
      await act(flow.paymentRequestId!, 'mark-paid').expect(204);

      const paymentRequest = await getPaymentRequest(flow.paymentRequestId!);
      expect(paymentRequest.status).toBe(PaymentRequestStatus.PAID);
      expect(paymentRequest.paidBy?.id).toBe(adminUserId);
      expect(paymentRequest.paidAt).not.toBeNull();
    });

    it('keeps the whole history in order, newest first', async () => {
      const logs = await getLogs(flow.paymentRequestId!);

      expect(logs.map((log) => log.action).reverse()).toEqual([
        PaymentRequestLogAction.CREATED,
        PaymentRequestLogAction.SENT,
        PaymentRequestLogAction.REJECTED,
        PaymentRequestLogAction.EXTRA_COST_UPDATED,
        PaymentRequestLogAction.SENT,
        PaymentRequestLogAction.PAID,
      ]);
    });

    it.each([
      ['cancel', 'post', 'cancel', { reason: 'Hủy' }],
      ['reject', 'post', 'reject', { reason: 'Từ chối' }],
      ['send', 'post', 'send', undefined],
      ['mark-paid', 'post', 'mark-paid', undefined],
      ['recreate', 'post', 'recreate', undefined],
      ['urgency', 'patch', 'urgency', { isUrgent: true }],
      ['extra-cost', 'patch', 'extra-cost', { extraCost: 1 }],
    ] as const)(
      'refuses %s on a paid request',
      async (_name, method, path, body) => {
        const response = await api(
          method,
          `/api/payment-requests/${flow.paymentRequestId!}/${path}`,
        )
          .send(body)
          .expect(409);

        expect(errorCodeOf(response)).toBe(ErrorCode.E158);
      },
    );

    it('still lets the invoice number and note change after payment', async () => {
      await patch(flow.paymentRequestId!, 'invoice')
        .send({ supplierInvoiceNo: 'HD-SAU-CHI' })
        .expect(204);
      await patch(flow.paymentRequestId!, 'note')
        .send({ note: 'Đã chi qua ngân hàng' })
        .expect(204);
      await patch(flow.paymentRequestId!, 'files')
        .send({ fileIds: [] })
        .expect(204);

      const paymentRequest = await getPaymentRequest(flow.paymentRequestId!);
      expect(paymentRequest.status).toBe(PaymentRequestStatus.PAID);
      expect(paymentRequest.supplierInvoiceNo).toBe('HD-SAU-CHI');
      expect(paymentRequest.note).toBe('Đã chi qua ngân hàng');
    });

    it('pages the history', async () => {
      const firstPage = await api(
        'get',
        `/api/payment-requests/${flow.paymentRequestId!}/logs?limit=4&page=1`,
      ).expect(200);
      const secondPage = await api(
        'get',
        `/api/payment-requests/${flow.paymentRequestId!}/logs?limit=4&page=2`,
      ).expect(200);

      const firstBody = firstPage.body as Page<PaymentRequestLog>;
      const secondBody = secondPage.body as Page<PaymentRequestLog>;
      expect(firstBody.pagination.totalRecords).toBe(6);
      expect(firstBody.data).toHaveLength(4);
      expect(secondBody.data).toHaveLength(2);
      expect(
        [...firstBody.data, ...secondBody.data].map((log) => log.createdAt),
      ).toEqual(
        [...firstBody.data, ...secondBody.data]
          .map((log) => log.createdAt)
          .sort()
          .reverse(),
      );
    });
  });

  describe('cancelling and recreating', () => {
    const cancelledStatusBlocks = [
      ['send', 'post', 'send', undefined],
      ['mark-paid', 'post', 'mark-paid', undefined],
      ['reject', 'post', 'reject', { reason: 'Từ chối' }],
      ['cancel', 'post', 'cancel', { reason: 'Hủy lần hai' }],
      ['urgency', 'patch', 'urgency', { isUrgent: true }],
      ['extra-cost', 'patch', 'extra-cost', { extraCost: 1 }],
      ['invoice', 'patch', 'invoice', { supplierInvoiceNo: 'HD-X' }],
      ['note', 'patch', 'note', { note: 'Ghi chú' }],
      ['files', 'patch', 'files', { fileIds: [] }],
    ] as const;

    it('cancels a draft with a trimmed reason', async () => {
      await patch(cancelFlow.paymentRequestId!, 'extra-cost')
        .send({ extraCost: 700, extraCostNote: 'Phí giao ngoài giờ' })
        .expect(204);
      await patch(cancelFlow.paymentRequestId!, 'note')
        .send({ note: 'Ghi chú cũ' })
        .expect(204);

      await act(cancelFlow.paymentRequestId!, 'cancel')
        .send({ reason: '  Nhập nhầm đơn  ' })
        .expect(204);

      const paymentRequest = await getPaymentRequest(
        cancelFlow.paymentRequestId!,
      );
      const [latestLog] = await getLogs(cancelFlow.paymentRequestId!);
      expect(paymentRequest.status).toBe(PaymentRequestStatus.CANCELLED);
      expect(paymentRequest.cancelledBy?.id).toBe(adminUserId);
      expect(paymentRequest.cancellationReason).toBe('Nhập nhầm đơn');
      expect(latestLog.action).toBe(PaymentRequestLogAction.CANCELLED);
      expect(latestLog.content).toContain('Nhập nhầm đơn');
    });

    it.each(cancelledStatusBlocks)(
      'refuses %s on a cancelled request',
      async (_name, method, path, body) => {
        const response = await api(
          method,
          `/api/payment-requests/${cancelFlow.paymentRequestId!}/${path}`,
        )
          .send(body)
          .expect(409);

        expect(errorCodeOf(response)).toBe(ErrorCode.E158);
      },
    );

    it('recreates it as a draft with the same code and a clean slate', async () => {
      const { code } = await getPaymentRequest(cancelFlow.paymentRequestId!);

      await act(cancelFlow.paymentRequestId!, 'recreate').expect(204);

      const paymentRequest = await getPaymentRequest(
        cancelFlow.paymentRequestId!,
      );
      const [latestLog] = await getLogs(cancelFlow.paymentRequestId!);
      expect(paymentRequest).toMatchObject({
        code,
        status: PaymentRequestStatus.DRAFT,
        requestedAmount: 20000,
        extraCost: 0,
        extraCostNote: null,
        sentBy: null,
        rejectionReason: null,
        cancelledBy: null,
        cancellationReason: null,
      });
      expect(latestLog).toMatchObject({
        action: PaymentRequestLogAction.CREATED,
        performerBy: { id: adminUserId },
      });
    });

    it('also cancels from the pending and the rejected status', async () => {
      await act(cancelFlow.paymentRequestId!, 'send').expect(204);
      await act(cancelFlow.paymentRequestId!, 'cancel')
        .send({ reason: 'Hủy khi chờ duyệt' })
        .expect(204);
      await act(cancelFlow.paymentRequestId!, 'recreate').expect(204);
      await act(cancelFlow.paymentRequestId!, 'send').expect(204);
      await act(cancelFlow.paymentRequestId!, 'reject')
        .send({ reason: 'Sai số tiền' })
        .expect(204);
      await act(cancelFlow.paymentRequestId!, 'cancel')
        .send({ reason: 'Hủy sau khi bị từ chối' })
        .expect(204);

      const paymentRequest = await getPaymentRequest(
        cancelFlow.paymentRequestId!,
      );
      expect(paymentRequest.status).toBe(PaymentRequestStatus.CANCELLED);
      expect(paymentRequest.cancellationReason).toBe('Hủy sau khi bị từ chối');
    });
  });

  describe('two accountants acting at once', () => {
    it('lets only one of mark-paid and reject win the pending request', async () => {
      await act(race.paymentRequestId!, 'send').expect(204);

      const [markPaid, reject] = await Promise.all([
        act(race.paymentRequestId!, 'mark-paid'),
        act(race.paymentRequestId!, 'reject').send({ reason: 'Đua lệnh' }),
      ]);

      expect([markPaid.status, reject.status].sort()).toEqual([204, 409]);
      const loser = markPaid.status === 409 ? markPaid : reject;
      expect(errorCodeOf(loser)).toBe(ErrorCode.E158);
      const paymentRequest = await getPaymentRequest(race.paymentRequestId!);
      expect(paymentRequest.status).toBe(
        markPaid.status === 204
          ? PaymentRequestStatus.PAID
          : PaymentRequestStatus.REJECTED,
      );
      const decisions = (await getLogs(race.paymentRequestId!)).filter((log) =>
        [
          PaymentRequestLogAction.PAID,
          PaymentRequestLogAction.REJECTED,
        ].includes(log.action),
      );
      expect(decisions).toHaveLength(1);
    });
  });
});
