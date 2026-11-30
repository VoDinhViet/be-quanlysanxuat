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
type Page<TRecord> = { data: TRecord[] };
type ErrorBody = { errorCode?: string };
type PurchaseOrderLine = {
  id: string;
  quantity: number;
  unitPrice: number | null;
  quotationUnit: string | null;
  quotationQuantity: number | null;
  quantityAdjustmentReason: string | null;
  receivedQuantity: number;
  purchaseRequestItem: { item: { id: string } };
};
type PurchaseOrder = {
  id: string;
  code: string;
  status: string;
  progress: string;
  orderDate: string;
  expectedDate: string | null;
  paymentTerm: string | null;
  note: string | null;
  supplier: { id: string };
  assignedUser: { id: string } | null;
  ordererBy: { id: string } | null;
  orderedAt: string | null;
  cancellerBy: { id: string } | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  quotation: { id: string } | null;
  quotationStatus: string | null;
  items: PurchaseOrderLine[];
  subtotal: number;
  vatPercent: number;
  vatAmount: number;
  otherCost: number;
  totalAmount: number;
  advancePaymentAmount: number;
  advancePaymentNote: string | null;
  balanceDue: number;
  closedAt: string | null;
  closureReason: string | null;
  canClose: boolean;
  closeBlockedBy: { id: string; code: string }[];
};
type LineSpec = {
  supplierNumber: 0 | 1;
  quantity: number;
  unitPrice: number;
  leadTimeDays?: number;
};
type ChainFixture = {
  quotationId: string;
  purchaseOrders: PurchaseOrder[];
};

describe('Purchase orders receiving and closing (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let unitId: string;
  let departmentId: string;
  let supplierIds: string[];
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

  const readPurchaseOrder = async (purchaseOrderId: string) =>
    (await admin('get', `/api/purchase-orders/${purchaseOrderId}`).expect(200))
      .body as PurchaseOrder;

  const createItem = async () => {
    const code = nextName('VTPO');
    await admin('post', '/api/items')
      .send({ name: `Vật tư ${code}`, code, unitId, type: 'DIRECT' })
      .expect(204);
    const items = await admin('get', `/api/items?q=${code}`).expect(200);
    return (items.body as Page<{ id: string; code: string }>).data[0];
  };

  // Dựng đơn mua qua API đúng luồng thật: ĐXMH duyệt -> báo giá gửi, duyệt -> một đơn Chờ xác nhận
  // cho mỗi NCC thắng thầu. Mỗi dòng là một vật tư riêng với một NCC báo giá.
  const createChain = async (lines: LineSpec[]): Promise<ChainFixture> => {
    const createdItems = await Promise.all(lines.map(() => createItem()));
    await admin('post', '/api/purchase-requests')
      .send({
        neededDate: '2026-12-31',
        departmentId,
        note: nextName('Đề xuất mua '),
        items: createdItems.map((item, position) => ({
          itemId: item.id,
          quantity: lines[position].quantity,
        })),
      })
      .expect(204);
    const requests = await admin(
      'get',
      `/api/purchase-requests?directKeyword=${createdItems[0].code}`,
    ).expect(200);
    const [{ id: purchaseRequestId }] = (requests.body as Page<{ id: string }>)
      .data;
    await admin(
      'post',
      `/api/purchase-requests/${purchaseRequestId}/send`,
    ).expect(204);
    await admin(
      'post',
      `/api/purchase-requests/${purchaseRequestId}/approve`,
    ).expect(204);
    const approvedRequest = await admin(
      'get',
      `/api/purchase-requests/${purchaseRequestId}`,
    ).expect(200);
    const requestLines = (
      approvedRequest.body as { items: { id: string; item: { id: string } }[] }
    ).items;

    await admin('post', '/api/purchase-quotations')
      .send({
        items: createdItems.map((item, position) => ({
          itemId: item.id,
          allocations: [
            {
              purchaseRequestItemId: requestLines.find(
                (requestLine) => requestLine.item.id === item.id,
              )!.id,
              quantity: lines[position].quantity,
            },
          ],
          suppliers: [
            {
              supplierId: supplierIds[lines[position].supplierNumber],
              unitPrice: lines[position].unitPrice,
              leadTimeDays: lines[position].leadTimeDays,
            },
          ],
        })),
      })
      .expect(204);
    const quotations = await admin(
      'get',
      `/api/purchase-quotations?q=${createdItems[0].code}`,
    ).expect(200);
    const [{ id: quotationId }] = (quotations.body as Page<{ id: string }>)
      .data;
    await admin('post', `/api/purchase-quotations/${quotationId}/send`).expect(
      204,
    );
    const comparison = await admin(
      'get',
      `/api/purchase-quotations/${quotationId}/comparison`,
    ).expect(200);
    const selectedSuppliers = (
      comparison.body as { id: string; suppliers: { id: string }[] }[]
    ).map((quotationItem) => ({
      quotationItemId: quotationItem.id,
      quotationItemSupplierId: quotationItem.suppliers[0].id,
    }));
    await admin('post', `/api/purchase-quotations/${quotationId}/approve`)
      .send({ selectedSuppliers })
      .expect(204);

    const orderPage = await admin(
      'get',
      `/api/purchase-orders?quotationId=${quotationId}`,
    ).expect(200);
    const purchaseOrders = await Promise.all(
      (orderPage.body as Page<{ id: string }>).data.map((order) =>
        readPurchaseOrder(order.id),
      ),
    );
    return { quotationId, purchaseOrders };
  };

  // Ngày giao đã qua thì đơn nằm trong danh sách quá hạn; mốc cũ để đứng đầu danh sách xếp theo ngày giao.
  const confirmOrder = async (
    purchaseOrderId: string,
    expectedDate = '2026-12-30',
  ) => {
    await admin('patch', `/api/purchase-orders/${purchaseOrderId}`)
      .send({ expectedDate, paymentTerm: 'NET_30' })
      .expect(204);
    await admin(
      'post',
      `/api/purchase-orders/${purchaseOrderId}/confirm`,
    ).expect(204);
  };

  const receiptLinesOf = (purchaseOrder: PurchaseOrder, quantities: number[]) =>
    quantities.flatMap((quantity, position) =>
      quantity > 0
        ? [
            {
              itemId: purchaseOrder.items[position].purchaseRequestItem.item.id,
              purchaseOrderItemId: purchaseOrder.items[position].id,
              quantity,
            },
          ]
        : [],
    );

  const createReceipt = (purchaseOrder: PurchaseOrder, quantities: number[]) =>
    admin('post', '/api/inventory-receipts').send({
      receiptType: 'PURCHASE',
      receiptDate: new Date().toISOString().slice(0, 10),
      supplierId: purchaseOrder.supplier.id,
      items: receiptLinesOf(purchaseOrder, quantities),
    });

  const confirmReceipt = async (
    purchaseOrder: PurchaseOrder,
    quantities: number[],
    post: boolean,
  ) => {
    const created = await createReceipt(purchaseOrder, quantities).expect(201);
    const { id: receiptId } = created.body as { id: string };
    await admin('post', `/api/inventory-receipts/${receiptId}/confirm`).expect(
      204,
    );
    if (post) {
      await admin('post', `/api/inventory-receipts/${receiptId}/post`).expect(
        204,
      );
    }
    return receiptId;
  };

  const findPaymentRequest = async (purchaseOrder: PurchaseOrder) => {
    const paymentRequests = await admin(
      'get',
      `/api/payment-requests?poCode=${purchaseOrder.code}`,
    ).expect(200);
    return (
      paymentRequests.body as Page<{
        id: string;
        status: string;
        requestedAmount: number;
        advancePaymentAmount: number;
      }>
    ).data[0];
  };

  let partialOrder: PurchaseOrder;
  let completedOrder: PurchaseOrder;
  let draftReceiptOrder: PurchaseOrder;
  let raceOrder: PurchaseOrder;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    const configService = app.get(ConfigService);
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        errorHttpStatusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        exceptionFactory: (errors) => new UnprocessableEntityException(errors),
      }),
    );
    app.useGlobalFilters(new GlobalExceptionFilter(configService));
    await app.init();

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: '123456' })
      .expect(200);
    adminToken = (login.body as { accessToken: string }).accessToken;
    const profile = await admin('get', '/api/users/me').expect(200);
    ({ departmentId } = profile.body as { departmentId: string });
    const units = await admin('get', '/api/units').expect(200);
    unitId = (units.body as { id: string }[])[0].id;
    const suppliers = await admin('get', '/api/suppliers?limit=2').expect(200);
    supplierIds = (suppliers.body as Page<{ id: string }>).data.map(
      (supplier) => supplier.id,
    );

    const partialChain = await createChain([
      { supplierNumber: 0, quantity: 10, unitPrice: 1000 },
      { supplierNumber: 0, quantity: 6, unitPrice: 500 },
    ]);
    const completedChain = await createChain([
      { supplierNumber: 1, quantity: 5, unitPrice: 200 },
    ]);
    const draftReceiptChain = await createChain([
      { supplierNumber: 1, quantity: 2, unitPrice: 100 },
    ]);
    const raceChain = await createChain([
      { supplierNumber: 0, quantity: 4, unitPrice: 100 },
    ]);
    [raceOrder] = raceChain.purchaseOrders;
    // Dòng của mỗi đơn xếp theo vật tư tạo trước nên giữ nguyên thứ tự khi đọc lại.
    [partialOrder] = partialChain.purchaseOrders;
    [completedOrder] = completedChain.purchaseOrders;
    [draftReceiptOrder] = draftReceiptChain.purchaseOrders;
    partialOrder.items.sort(
      (first, second) => second.quantity - first.quantity,
    );
    await confirmOrder(partialOrder.id, '2000-01-01');
    await confirmOrder(completedOrder.id);
    await confirmOrder(draftReceiptOrder.id);
    await confirmOrder(raceOrder.id);
    await confirmReceipt(raceOrder, [3], true);
  });

  afterAll(async () => {
    await app.close();
  });

  let unpostedReceiptId: string;

  describe('received quantity against ordered quantity', () => {
    it('starts ORDERED with nothing received and nothing to close', async () => {
      const purchaseOrder = await readPurchaseOrder(partialOrder.id);

      expect(purchaseOrder).toMatchObject({
        status: 'ORDERED',
        progress: 'ORDERED',
        canClose: false,
        closeBlockedBy: [],
        closedAt: null,
      });
      expect(purchaseOrder.items.map((line) => line.receivedQuantity)).toEqual([
        0, 0,
      ]);
    });

    it('rejects closing an order that received nothing with 400 E286', async () => {
      const response = await admin(
        'post',
        `/api/purchase-orders/${partialOrder.id}/close`,
      )
        .send({ reason: 'Chưa nhận gì' })
        .expect(400);

      expect(errorCodeOf(response)).toBe(ErrorCode.E286);
    });

    it('does not count a confirmed receipt that is not posted yet', async () => {
      unpostedReceiptId = await confirmReceipt(partialOrder, [4], false);

      const purchaseOrder = await readPurchaseOrder(partialOrder.id);

      expect(purchaseOrder.progress).toBe('ORDERED');
      expect(purchaseOrder.items[0].receivedQuantity).toBe(0);
    });

    it('rejects closing while a receipt of the order is not posted with 409 E285', async () => {
      const response = await admin(
        'post',
        `/api/purchase-orders/${partialOrder.id}/close`,
      )
        .send({ reason: 'Đóng sớm' })
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E285);
    });

    it('counts the receipt once it is posted and the order becomes RECEIVING', async () => {
      await admin(
        'post',
        `/api/inventory-receipts/${unpostedReceiptId}/post`,
      ).expect(204);

      const purchaseOrder = await readPurchaseOrder(partialOrder.id);

      expect(purchaseOrder.progress).toBe('RECEIVING');
      expect(purchaseOrder.items.map((line) => line.receivedQuantity)).toEqual([
        4, 0,
      ]);
      expect(purchaseOrder).toMatchObject({
        canClose: true,
        closeBlockedBy: [],
      });
    });

    it('rejects a receipt that would take a line over its ordered quantity with 400 E154', async () => {
      const response = await createReceipt(partialOrder, [7]).expect(400);

      expect(errorCodeOf(response)).toBe(ErrorCode.E154);
    });

    it('lists the order as overdue with its ordered and received quantities', async () => {
      const overdue = await admin(
        'get',
        '/api/purchase-orders/overdue?limit=50',
      ).expect(200);

      const entry = (
        overdue.body as {
          id: string;
          orderedQuantity: number;
          receivedQuantity: number;
          daysOverdue: number;
          expectedDate: string;
        }[]
      ).find((candidate) => candidate.id === partialOrder.id);
      expect(entry).toMatchObject({
        orderedQuantity: 16,
        receivedQuantity: 4,
        expectedDate: '2000-01-01',
      });
      expect(entry!.daysOverdue).toBeGreaterThan(9000);
    });

    it('rejects cancelling an order that has a posted receipt with 409 E124', async () => {
      const response = await admin(
        'post',
        `/api/purchase-orders/${partialOrder.id}/cancel`,
      )
        .send({ reason: 'Muốn huỷ' })
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E124);
      expect((await readPurchaseOrder(partialOrder.id)).status).toBe('ORDERED');
    });
  });

  describe('closing early', () => {
    it('cuts the lines to what was received, drops the line that got nothing and keeps the status', async () => {
      await admin('post', `/api/purchase-orders/${partialOrder.id}/close`)
        .send({ reason: 'NCC không giao thêm' })
        .expect(204);

      const purchaseOrder = await readPurchaseOrder(partialOrder.id);
      expect(purchaseOrder).toMatchObject({
        status: 'ORDERED',
        closureReason: 'NCC không giao thêm',
        canClose: false,
        subtotal: 4000,
        totalAmount: 4000,
      });
      expect(purchaseOrder.closedAt).not.toBeNull();
      expect(purchaseOrder.items).toHaveLength(1);
      expect(purchaseOrder.items[0]).toMatchObject({
        quantity: 4,
        receivedQuantity: 4,
        quantityAdjustmentReason:
          'Đóng sớm: đặt 10, nhận 4. NCC không giao thêm',
      });
    });

    it('treats the closed order as fully received', async () => {
      expect((await readPurchaseOrder(partialOrder.id)).progress).toBe(
        'COMPLETED',
      );
    });

    it('opens a payment request for the received quantity', async () => {
      const paymentRequest = await findPaymentRequest(partialOrder);

      expect(paymentRequest).toMatchObject({
        status: 'DRAFT',
        requestedAmount: 4000,
      });
    });

    it('takes the order off the overdue list', async () => {
      const overdue = await admin(
        'get',
        '/api/purchase-orders/overdue?limit=50',
      ).expect(200);

      expect(
        (overdue.body as { id: string }[]).map((entry) => entry.id),
      ).not.toContain(partialOrder.id);
    });

    it('rejects closing twice with 409 E122', async () => {
      const response = await admin(
        'post',
        `/api/purchase-orders/${partialOrder.id}/close`,
      )
        .send({ reason: 'Lần hai' })
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E122);
    });

    it('rejects closing an order that is not ORDERED with 409 E122', async () => {
      const waiting = await createChain([
        { supplierNumber: 0, quantity: 1, unitPrice: 100 },
      ]);

      const response = await admin(
        'post',
        `/api/purchase-orders/${waiting.purchaseOrders[0].id}/close`,
      )
        .send({ reason: 'Chưa đặt' })
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E122);
    });

    it('rejects closing an order that received everything with 400 E286', async () => {
      await admin(
        'patch',
        `/api/purchase-orders/${completedOrder.id}/advance-payment`,
      )
        .send({ advancePaymentAmount: 300 })
        .expect(204);
      await confirmReceipt(completedOrder, [5], true);

      const response = await admin(
        'post',
        `/api/purchase-orders/${completedOrder.id}/close`,
      )
        .send({ reason: 'Nhận đủ rồi' })
        .expect(400);

      expect(errorCodeOf(response)).toBe(ErrorCode.E286);
    });
  });

  describe('two people closing the same order at once', () => {
    it('lets one close go through and answers the other with 409 E122', async () => {
      const closing = () =>
        admin('post', `/api/purchase-orders/${raceOrder.id}/close`).send({
          reason: 'Đóng cùng lúc',
        });

      const [first, second] = await Promise.all([closing(), closing()]);

      expect([first.status, second.status].sort()).toEqual([204, 409]);
      const loser = first.status === 409 ? first : second;
      expect(errorCodeOf(loser)).toBe(ErrorCode.E122);
      const purchaseOrder = await readPurchaseOrder(raceOrder.id);
      expect(purchaseOrder.items[0]).toMatchObject({
        quantity: 3,
        quantityAdjustmentReason: 'Đóng sớm: đặt 4, nhận 3. Đóng cùng lúc',
      });
    });
  });

  describe('payment request of a fully received order', () => {
    it('is opened as DRAFT for the received amount less the advance', async () => {
      expect((await readPurchaseOrder(completedOrder.id)).progress).toBe(
        'COMPLETED',
      );

      expect(await findPaymentRequest(completedOrder)).toMatchObject({
        status: 'DRAFT',
        requestedAmount: 700,
        advancePaymentAmount: 300,
      });
    });

    it('follows a new advance while the request is still a draft', async () => {
      await admin(
        'patch',
        `/api/purchase-orders/${completedOrder.id}/advance-payment`,
      )
        .send({ advancePaymentAmount: 400 })
        .expect(204);

      expect(await findPaymentRequest(completedOrder)).toMatchObject({
        requestedAmount: 600,
        advancePaymentAmount: 400,
      });
    });

    it('rejects a new advance once the request waits for accounting with 409 E317', async () => {
      const paymentRequest = await findPaymentRequest(completedOrder);
      await admin(
        'post',
        `/api/payment-requests/${paymentRequest.id}/send`,
      ).expect(204);

      const response = await admin(
        'patch',
        `/api/purchase-orders/${completedOrder.id}/advance-payment`,
      )
        .send({ advancePaymentAmount: 100 })
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E317);
      expect(
        (await readPurchaseOrder(completedOrder.id)).advancePaymentAmount,
      ).toBe(400);
    });

    it('rejects a new advance once the request is paid with 409 E284', async () => {
      const paymentRequest = await findPaymentRequest(completedOrder);
      await admin(
        'post',
        `/api/payment-requests/${paymentRequest.id}/mark-paid`,
      ).expect(204);

      const response = await admin(
        'patch',
        `/api/purchase-orders/${completedOrder.id}/advance-payment`,
      )
        .send({ advancePaymentAmount: 100 })
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E284);
    });
  });

  describe('cancelling an order that has a draft receipt', () => {
    it('cancels the draft receipt that held only this order', async () => {
      const created = await createReceipt(draftReceiptOrder, [2]).expect(201);
      const { id: receiptId } = created.body as { id: string };

      await admin('post', `/api/purchase-orders/${draftReceiptOrder.id}/cancel`)
        .send({ reason: 'Huỷ đơn có phiếu nháp' })
        .expect(204);

      const receipt = await admin(
        'get',
        `/api/inventory-receipts/${receiptId}`,
      ).expect(200);
      expect(receipt.body).toMatchObject({ status: 'CANCELLED' });
    });

    it('rejects a receipt for an order that is no longer ORDERED with 400 E145', async () => {
      const response = await createReceipt(draftReceiptOrder, [1]).expect(400);

      expect(errorCodeOf(response)).toBe(ErrorCode.E145);
    });
  });
});
