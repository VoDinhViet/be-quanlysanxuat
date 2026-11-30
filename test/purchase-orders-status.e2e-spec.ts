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
  canReopenQuotation: boolean;
  reopenBlockedBy: { id: string; code: string }[];
};
type LineSpec = {
  supplierNumber: 0 | 1;
  quantity: number;
  unitPrice: number;
  leadTimeDays?: number;
  quotationUnit?: string;
  quotationQuantity?: number;
};
type ChainFixture = {
  quotationId: string;
  purchaseOrders: PurchaseOrder[];
};

const DAY_MS = 24 * 60 * 60 * 1000;
const unknownId = '00000000-0000-4000-8000-000000000000';

describe('Purchase orders status flow (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let unitId: string;
  let departmentId: string;
  let adminUserId: string;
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
              quotationUnit: lines[position].quotationUnit,
              quotationQuantity: lines[position].quotationQuantity,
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

  const orderOfSupplier = (chain: ChainFixture, supplierNumber: 0 | 1) =>
    chain.purchaseOrders.find(
      (order) => order.supplier.id === supplierIds[supplierNumber],
    )!;

  const readQuotationStatus = async (quotationId: string) =>
    (
      (
        await admin('get', `/api/purchase-quotations/${quotationId}`).expect(
          200,
        )
      ).body as { status: string }
    ).status;

  // Đặt đủ ngày giao và điều khoản để xác nhận được.
  const makeConfirmable = (purchaseOrderId: string) =>
    admin('patch', `/api/purchase-orders/${purchaseOrderId}`)
      .send({ expectedDate: '2026-12-30', paymentTerm: 'NET_30' })
      .expect(204);

  let mainChain: ChainFixture;
  let reopenChain: ChainFixture;
  let singleChain: ChainFixture;
  let unitChain: ChainFixture;
  let firstOrder: PurchaseOrder;
  let secondOrder: PurchaseOrder;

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
    ({ departmentId, userId: adminUserId } = profile.body as {
      departmentId: string;
      userId: string;
    });
    const units = await admin('get', '/api/units').expect(200);
    unitId = (units.body as { id: string }[])[0].id;
    const suppliers = await admin('get', '/api/suppliers?limit=2').expect(200);
    supplierIds = (suppliers.body as Page<{ id: string }>).data.map(
      (supplier) => supplier.id,
    );

    mainChain = await createChain([
      { supplierNumber: 0, quantity: 10, unitPrice: 1000, leadTimeDays: 3 },
      { supplierNumber: 0, quantity: 5, unitPrice: 2000, leadTimeDays: 10 },
      { supplierNumber: 1, quantity: 4, unitPrice: 500, leadTimeDays: 7 },
    ]);
    firstOrder = orderOfSupplier(mainChain, 0);
    secondOrder = orderOfSupplier(mainChain, 1);
    reopenChain = await createChain([
      { supplierNumber: 0, quantity: 3, unitPrice: 100 },
      { supplierNumber: 1, quantity: 3, unitPrice: 100 },
    ]);
    singleChain = await createChain([
      { supplierNumber: 0, quantity: 2, unitPrice: 100 },
    ]);
    unitChain = await createChain([
      {
        supplierNumber: 0,
        quantity: 10,
        unitPrice: 100,
        quotationUnit: 'Thùng',
        quotationQuantity: 2,
      },
    ]);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('orders made by approving a quotation', () => {
    it('opens one pending order per winning supplier with its own DMH code', () => {
      expect(mainChain.purchaseOrders).toHaveLength(2);
      expect(firstOrder.code).toMatch(/^DMH-/);
      expect(secondOrder.code).toMatch(/^DMH-/);
      expect(firstOrder.code).not.toBe(secondOrder.code);
      expect(firstOrder).toMatchObject({
        status: 'PENDING_CONFIRMATION',
        progress: 'PENDING_CONFIRMATION',
        paymentTerm: null,
        quotationStatus: 'APPROVED',
        ordererBy: null,
        assignedUser: null,
      });
      expect(firstOrder.quotation?.id).toBe(mainChain.quotationId);
    });

    it('groups the lines of one supplier into one order and prices them from the quotation', () => {
      expect(firstOrder.items).toHaveLength(2);
      expect(
        firstOrder.items.map((line) => [line.quantity, line.unitPrice]).sort(),
      ).toEqual([
        [10, 1000],
        [5, 2000],
      ]);
      expect(secondOrder.items).toHaveLength(1);
    });

    it('sets the expected date from the longest lead time among the lines of the supplier', () => {
      const leadTime =
        Date.parse(firstOrder.expectedDate!) - Date.parse(firstOrder.orderDate);
      expect(leadTime).toBe(10 * DAY_MS);
    });

    // Phải tìm báo giá bằng `q` thay cho `purchaseRequestId`, vì bộ lọc này đang làm câu truy vấn lỗi.
    it.todo(
      'GET /api/purchase-quotations?purchaseRequestId=... (và directKeyword) kỳ vọng 200, thực tế 500 vì truy vấn tham chiếu "purchase_quotations" thay cho bí danh "purchaseQuotations"',
    );

    it('leaves the expected date empty when no line has a lead time', () => {
      expect(singleChain.purchaseOrders[0].expectedDate).toBeNull();
    });
  });

  describe('editing a pending order', () => {
    it('saves the payment term, the note, the VAT and the other cost and recomputes the totals', async () => {
      await admin('patch', `/api/purchase-orders/${firstOrder.id}`)
        .send({
          paymentTerm: 'NET_90',
          note: 'Giao giờ hành chính',
          vatPercent: 10,
          otherCost: 500,
          otherCostNote: 'Phí vận chuyển',
        })
        .expect(204);

      const purchaseOrder = await readPurchaseOrder(firstOrder.id);

      expect(purchaseOrder).toMatchObject({
        paymentTerm: 'NET_90',
        note: 'Giao giờ hành chính',
        vatPercent: 10,
        otherCost: 500,
        subtotal: 20000,
        vatAmount: 2000,
        totalAmount: 22500,
        balanceDue: 22500,
      });
    });

    it('assigns a person in charge and clears it again with null', async () => {
      await admin('patch', `/api/purchase-orders/${firstOrder.id}`)
        .send({ assignedUserId: adminUserId })
        .expect(204);
      expect((await readPurchaseOrder(firstOrder.id)).assignedUser?.id).toBe(
        adminUserId,
      );

      await admin('patch', `/api/purchase-orders/${firstOrder.id}`)
        .send({ assignedUserId: null })
        .expect(204);
      expect((await readPurchaseOrder(firstOrder.id)).assignedUser).toBeNull();
    });

    it('rejects an unknown person in charge with 404 E136', async () => {
      const response = await admin(
        'patch',
        `/api/purchase-orders/${firstOrder.id}`,
      )
        .send({ assignedUserId: unknownId })
        .expect(404);

      expect(errorCodeOf(response)).toBe(ErrorCode.E136);
    });

    it('rejects an unknown purchase order with 404 E121 on every write route', async () => {
      const patch = await admin('patch', `/api/purchase-orders/${unknownId}`)
        .send({ note: 'x' })
        .expect(404);
      const confirm = await admin(
        'post',
        `/api/purchase-orders/${unknownId}/confirm`,
      ).expect(404);
      const cancel = await admin(
        'post',
        `/api/purchase-orders/${unknownId}/cancel`,
      )
        .send({ reason: 'x' })
        .expect(404);

      expect(errorCodeOf(patch)).toBe(ErrorCode.E121);
      expect(errorCodeOf(confirm)).toBe(ErrorCode.E121);
      expect(errorCodeOf(cancel)).toBe(ErrorCode.E121);
      await admin('get', `/api/purchase-orders/${unknownId}`).expect(404);
    });

    it('changes the price and the quantity of a line and the totals follow', async () => {
      const [line] = firstOrder.items.filter(
        (candidate) => candidate.unitPrice === 1000,
      );

      await admin(
        'patch',
        `/api/purchase-orders/${firstOrder.id}/items/${line.id}`,
      )
        .send({
          quantity: 8,
          unitPrice: 1500,
          quantityAdjustmentReason: 'Tồn kho còn',
        })
        .expect(204);

      const purchaseOrder = await readPurchaseOrder(firstOrder.id);
      expect(
        purchaseOrder.items.find((candidate) => candidate.id === line.id),
      ).toMatchObject({
        quantity: 8,
        unitPrice: 1500,
        quantityAdjustmentReason: 'Tồn kho còn',
      });
      // 8 x 1500 + 5 x 2000 = 22000, thuế 10% = 2200, chi phí khác 500.
      expect(purchaseOrder).toMatchObject({
        subtotal: 22000,
        vatAmount: 2200,
        totalAmount: 24700,
      });
    });

    it('rejects a line of another order with 404 E123', async () => {
      const response = await admin(
        'patch',
        `/api/purchase-orders/${firstOrder.id}/items/${secondOrder.items[0].id}`,
      )
        .send({ quantity: 1 })
        .expect(404);

      expect(errorCodeOf(response)).toBe(ErrorCode.E123);
    });

    it('prices a line that was quoted per box by the quotation quantity and lets that quantity change', async () => {
      const [order] = unitChain.purchaseOrders;
      expect(order.items[0]).toMatchObject({
        quantity: 10,
        quotationUnit: 'Thùng',
        quotationQuantity: 2,
      });
      expect(order.subtotal).toBe(200);

      await admin(
        'patch',
        `/api/purchase-orders/${order.id}/items/${order.items[0].id}`,
      )
        .send({ quotationQuantity: 3 })
        .expect(204);

      const purchaseOrder = await readPurchaseOrder(order.id);
      expect(purchaseOrder.items[0].quotationQuantity).toBe(3);
      expect(purchaseOrder.subtotal).toBe(300);
      const listed = await admin(
        'get',
        `/api/purchase-orders?q=${order.code}`,
      ).expect(200);
      expect(
        (listed.body as Page<{ totalAmount: number }>).data[0].totalAmount,
      ).toBe(300);
    });

    it('rejects a quotation quantity on a line with no quotation unit with 422 E316', async () => {
      const response = await admin(
        'patch',
        `/api/purchase-orders/${firstOrder.id}/items/${firstOrder.items[0].id}`,
      )
        .send({ quotationQuantity: 3 })
        .expect(422);

      expect(errorCodeOf(response)).toBe(ErrorCode.E316);
    });
  });

  describe('confirming', () => {
    it('asks for the expected date first with 400 E134', async () => {
      const [order] = singleChain.purchaseOrders;

      const response = await admin(
        'post',
        `/api/purchase-orders/${order.id}/confirm`,
      ).expect(400);

      expect(errorCodeOf(response)).toBe(ErrorCode.E134);
    });

    it('then asks for the payment term with 400 E156', async () => {
      const [order] = singleChain.purchaseOrders;
      await admin('patch', `/api/purchase-orders/${order.id}`)
        .send({ expectedDate: '2026-12-30' })
        .expect(204);

      const response = await admin(
        'post',
        `/api/purchase-orders/${order.id}/confirm`,
      ).expect(400);

      expect(errorCodeOf(response)).toBe(ErrorCode.E156);
      expect((await readPurchaseOrder(order.id)).status).toBe(
        'PENDING_CONFIRMATION',
      );
    });

    it('moves the order to ORDERED and records who ordered and when', async () => {
      await makeConfirmable(firstOrder.id);

      await admin(
        'post',
        `/api/purchase-orders/${firstOrder.id}/confirm`,
      ).expect(204);

      const purchaseOrder = await readPurchaseOrder(firstOrder.id);
      expect(purchaseOrder).toMatchObject({
        status: 'ORDERED',
        progress: 'ORDERED',
        ordererBy: { id: adminUserId },
      });
      expect(purchaseOrder.orderedAt).not.toBeNull();
    });

    it('makes the confirming user the person in charge when nobody was assigned', async () => {
      expect((await readPurchaseOrder(firstOrder.id)).assignedUser?.id).toBe(
        adminUserId,
      );
    });

    it('rejects confirming twice with 409 E122', async () => {
      const response = await admin(
        'post',
        `/api/purchase-orders/${firstOrder.id}/confirm`,
      ).expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E122);
    });

    it('rejects editing the header and a line of an ordered order with 409 E122', async () => {
      const header = await admin(
        'patch',
        `/api/purchase-orders/${firstOrder.id}`,
      )
        .send({ note: 'Sửa muộn' })
        .expect(409);
      const line = await admin(
        'patch',
        `/api/purchase-orders/${firstOrder.id}/items/${firstOrder.items[0].id}`,
      )
        .send({ quantity: 1 })
        .expect(409);

      expect(errorCodeOf(header)).toBe(ErrorCode.E122);
      expect(errorCodeOf(line)).toBe(ErrorCode.E122);
      expect((await readPurchaseOrder(firstOrder.id)).note).toBe(
        'Giao giờ hành chính',
      );
    });
  });

  describe('advance payment', () => {
    it('records the advance and the balance due drops by the same amount', async () => {
      await admin(
        'patch',
        `/api/purchase-orders/${firstOrder.id}/advance-payment`,
      )
        .send({ advancePaymentAmount: 4700, advancePaymentNote: 'Đợt 1' })
        .expect(204);

      expect(await readPurchaseOrder(firstOrder.id)).toMatchObject({
        advancePaymentAmount: 4700,
        advancePaymentNote: 'Đợt 1',
        totalAmount: 24700,
        balanceDue: 20000,
      });
    });

    it('rejects an advance above the order total with 422 E312', async () => {
      const response = await admin(
        'patch',
        `/api/purchase-orders/${firstOrder.id}/advance-payment`,
      )
        .send({ advancePaymentAmount: 24701 })
        .expect(422);

      expect(errorCodeOf(response)).toBe(ErrorCode.E312);
      expect(
        (await readPurchaseOrder(firstOrder.id)).advancePaymentAmount,
      ).toBe(4700);
    });

    it('accepts an advance equal to the total and clears the note when none is sent', async () => {
      await admin(
        'patch',
        `/api/purchase-orders/${firstOrder.id}/advance-payment`,
      )
        .send({ advancePaymentAmount: 24700 })
        .expect(204);

      expect(await readPurchaseOrder(firstOrder.id)).toMatchObject({
        advancePaymentAmount: 24700,
        advancePaymentNote: null,
        balanceDue: 0,
      });
    });

    it('can be set while the order still waits for confirmation', async () => {
      await admin(
        'patch',
        `/api/purchase-orders/${secondOrder.id}/advance-payment`,
      )
        .send({ advancePaymentAmount: 100 })
        .expect(204);

      expect(
        (await readPurchaseOrder(secondOrder.id)).advancePaymentAmount,
      ).toBe(100);
    });

    it('rejects an advance on an unknown order with 404 E121', async () => {
      const response = await admin(
        'patch',
        `/api/purchase-orders/${unknownId}/advance-payment`,
      )
        .send({ advancePaymentAmount: 1 })
        .expect(404);

      expect(errorCodeOf(response)).toBe(ErrorCode.E121);
    });
  });

  describe('cancelling', () => {
    it('rejects reopening the quotation while another order of it is ORDERED with 409 E133', async () => {
      const blocked = await readPurchaseOrder(secondOrder.id);
      expect(blocked).toMatchObject({
        canReopenQuotation: false,
        reopenBlockedBy: [{ id: firstOrder.id, code: firstOrder.code }],
      });

      const response = await admin(
        'post',
        `/api/purchase-orders/${secondOrder.id}/cancel`,
      )
        .send({ reason: 'Sửa giá', reopenQuotation: true })
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E133);
      expect((await readPurchaseOrder(secondOrder.id)).status).toBe(
        'PENDING_CONFIRMATION',
      );
      expect(await readQuotationStatus(mainChain.quotationId)).toBe('APPROVED');
    });

    it('cancels a pending order with the reason and keeps the quotation approved while another order is active', async () => {
      await admin('post', `/api/purchase-orders/${secondOrder.id}/cancel`)
        .send({ reason: 'NCC hết hàng' })
        .expect(204);

      const purchaseOrder = await readPurchaseOrder(secondOrder.id);
      expect(purchaseOrder).toMatchObject({
        status: 'CANCELLED',
        progress: 'CANCELLED',
        cancellationReason: 'NCC hết hàng',
        cancellerBy: { id: adminUserId },
      });
      expect(purchaseOrder.cancelledAt).not.toBeNull();
      expect(await readQuotationStatus(mainChain.quotationId)).toBe('APPROVED');
    });

    it('rejects cancelling twice, and confirming or editing a cancelled order, with 409 E122', async () => {
      const cancelAgain = await admin(
        'post',
        `/api/purchase-orders/${secondOrder.id}/cancel`,
      )
        .send({ reason: 'Lần hai' })
        .expect(409);
      const confirm = await admin(
        'post',
        `/api/purchase-orders/${secondOrder.id}/confirm`,
      ).expect(409);
      const edit = await admin(
        'patch',
        `/api/purchase-orders/${secondOrder.id}`,
      )
        .send({ note: 'x' })
        .expect(409);

      expect(errorCodeOf(cancelAgain)).toBe(ErrorCode.E122);
      expect(errorCodeOf(confirm)).toBe(ErrorCode.E122);
      expect(errorCodeOf(edit)).toBe(ErrorCode.E122);
    });

    it('rejects an advance on a cancelled order with 409 E313', async () => {
      const response = await admin(
        'patch',
        `/api/purchase-orders/${secondOrder.id}/advance-payment`,
      )
        .send({ advancePaymentAmount: 1 })
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E313);
    });

    it('reopens the quotation as DRAFT and drops the other pending order when asked to', async () => {
      const [reopened, dropped] = [
        orderOfSupplier(reopenChain, 0),
        orderOfSupplier(reopenChain, 1),
      ];
      expect((await readPurchaseOrder(reopened.id)).canReopenQuotation).toBe(
        true,
      );

      await admin('post', `/api/purchase-orders/${reopened.id}/cancel`)
        .send({ reason: 'Sửa giá', reopenQuotation: true })
        .expect(204);

      expect((await readPurchaseOrder(reopened.id)).status).toBe('CANCELLED');
      await admin('get', `/api/purchase-orders/${dropped.id}`).expect(404);
      expect(await readQuotationStatus(reopenChain.quotationId)).toBe('DRAFT');
    });

    it('cancels the quotation too when the last active order is cancelled without reopening', async () => {
      const [order] = singleChain.purchaseOrders;

      await admin('post', `/api/purchase-orders/${order.id}/cancel`)
        .send({ reason: 'Không mua nữa' })
        .expect(204);

      const quotation = await admin(
        'get',
        `/api/purchase-quotations/${singleChain.quotationId}`,
      ).expect(200);
      expect(quotation.body).toMatchObject({
        status: 'CANCELLED',
        cancellationReason: `Huỷ đơn mua ${order.code}: Không mua nữa`,
      });
    });

    it('cancels an ORDERED order that has received nothing', async () => {
      await admin('post', `/api/purchase-orders/${firstOrder.id}/cancel`)
        .send({ reason: 'Huỷ cả đơn đã đặt' })
        .expect(204);

      expect(await readPurchaseOrder(firstOrder.id)).toMatchObject({
        status: 'CANCELLED',
        cancellationReason: 'Huỷ cả đơn đã đặt',
      });
      expect(await readQuotationStatus(mainChain.quotationId)).toBe(
        'CANCELLED',
      );
    });
  });
});
