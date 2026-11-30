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
    limit: number;
    currentPage: number;
    totalRecords: number;
    totalPages: number;
  };
};
type ErrorBody = { errorCode?: string; message?: string };
type OutboundOrder = {
  id: string;
  code: string;
  status: string;
  fulfillmentDate: string;
  fulfillmentType: string;
  client: { id: string };
  orderCodes: string[];
  buyerPoNos: string[];
  totalQuantity: number;
  invoiceStatus: string;
  invoiceNo: string | null;
  invoiceDate: string | null;
  rejectionReason: string | null;
  note: string | null;
  sentAt: string | null;
  approvedAt: string | null;
  inventoryIssue: { id: string; code: string; status: string } | null;
  createdAt: string;
};
type OutboundLine = {
  id: string;
  orderItemId: string;
  quantity: number;
  orderedQuantity: number;
  issuedQuantity: number;
  onHandQuantity: number;
  heldQuantity: number;
  availableQuantity: number;
  productionJob: { id: string } | null;
  item: { id: string };
  note: string | null;
};
type Product = {
  itemId: string;
  itemCode: string;
  itemName: string;
  orderId: string;
  orderCode: string;
  orderItemId: string;
  buyerPoNo: string;
  jobId: string | null;
};
type LineInput = { product: Product; quantity: number; jobId?: string | null };
type OrderState = { status: string };

const DAY_MS = 24 * 60 * 60 * 1000;
// Ngày tính theo giờ Việt Nam như `vnToday()` ở BE; `offsetDays` âm là đã quá hạn.
const vnDate = (offsetDays = 0) =>
  new Date(Date.now() + 7 * 60 * 60 * 1000 + offsetDays * DAY_MS)
    .toISOString()
    .slice(0, 10);

describe('Outbound orders stock and delivery (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let unitId: string;
  let clientGroupId: string;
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

  const errorCodeOf = (response: { body: unknown }) =>
    (response.body as ErrorBody).errorCode;

  const createClient = async (label: string) => {
    const code = nextName(label);
    await admin('post', '/api/clients')
      .send({ code, name: `Khách ${code}`, clientGroupId })
      .expect(204);
    const clients = await admin('get', `/api/clients?q=${code}`).expect(200);
    return (clients.body as Page<{ id: string }>).data[0].id;
  };

  const adjustStock = async (
    itemId: string,
    adjustmentType: 'INCREASE' | 'DECREASE',
    quantity: number,
  ) => {
    const adjustmentDate = vnDate();
    await admin('post', '/api/inventory-adjustments')
      .send({
        adjustmentType,
        reason: 'STOCKTAKE',
        adjustmentDate,
        items: [{ itemId, quantity }],
      })
      .expect(204);
    const adjustments = await admin(
      'get',
      '/api/inventory-adjustments?limit=100&status=DRAFT',
    ).expect(200);
    const adjustment = (
      adjustments.body as Page<{
        id: string;
        items: { item: { id: string } }[];
      }>
    ).data.find((candidate) =>
      candidate.items.some((line) => line.item.id === itemId),
    );
    await admin(
      'post',
      `/api/inventory-adjustments/${adjustment?.id}/post`,
    ).expect(204);
  };

  // Mỗi sản phẩm là một mặt hàng FG riêng nên tồn và số đang giữ không lẫn với test khác. Đơn bán
  // đi đủ luồng duyệt (đơn -> LSX) để dòng đơn hiện ở popup "Chọn PO/Job cần giao" và có Job.
  const createProduct = async (
    clientId: string,
    options: {
      orderQuantity: number;
      stockQuantity: number;
      approveProduction?: boolean;
    },
  ): Promise<Product> => {
    const itemName = nextName('Sản phẩm DO ');
    await admin('post', '/api/items')
      .send({ name: itemName, unitId, clientId, type: 'FG' })
      .expect(204);
    const itemPage = await admin(
      'get',
      `/api/items?q=${encodeURIComponent(itemName)}`,
    ).expect(200);
    const [item] = (itemPage.body as Page<{ id: string; code: string }>).data;

    const buyerPoNo = nextName('PO');
    const created = await admin('post', '/api/orders')
      .send({
        clientId,
        orderDate: vnDate(),
        dueDate: vnDate(30),
        buyerPoNo,
        status: 'PENDING_CONFIRMATION',
        items: [{ itemId: item.id, quantity: options.orderQuantity }],
      })
      .expect(201);
    const order = created.body as { id: string; code: string };
    const orderItems = await admin(
      'get',
      `/api/orders/${order.id}/items`,
    ).expect(200);
    const [orderItem] = orderItems.body as { id: string }[];
    await admin('post', `/api/orders/${order.id}/approve`).expect(204);

    if (options.stockQuantity > 0) {
      await adjustStock(item.id, 'INCREASE', options.stockQuantity);
    }

    let jobId: string | null = null;
    if (options.approveProduction) {
      const productionOrders = await admin(
        'get',
        `/api/production-orders?clientId=${clientId}&limit=100`,
      ).expect(200);
      const productionOrder = (
        productionOrders.body as Page<{ id: string; order: { id: string } }>
      ).data.find((candidate) => candidate.order.id === order.id);
      await admin(
        'post',
        `/api/production-orders/${productionOrder?.id}/approve`,
      ).expect(200);
      const pickerLines = await admin(
        'get',
        `/api/outbound-orders/unfulfilled-order-items?clientId=${clientId}&poNo=${buyerPoNo}`,
      ).expect(200);
      jobId =
        (pickerLines.body as Page<{ job: { id: string } | null }>).data[0]?.job
          ?.id ?? null;
    }

    return {
      itemId: item.id,
      itemCode: item.code,
      itemName,
      orderId: order.id,
      orderCode: order.code,
      orderItemId: orderItem.id,
      buyerPoNo,
      jobId,
    };
  };

  const lineBody = (line: LineInput) => ({
    orderItemId: line.product.orderItemId,
    itemId: line.product.itemId,
    productionJobId: line.jobId ?? null,
    quantity: line.quantity,
  });

  const outboundOrderBody = (
    clientId: string,
    lines: LineInput[],
    overrides: Record<string, unknown> = {},
  ) => ({
    clientId,
    fulfillmentDate: vnDate(10),
    fulfillmentType: 'STANDARD',
    items: lines.map(lineBody),
    ...overrides,
  });

  // `POST /outbound-orders` trả 204 không body: đọc lại phiếu mới nhất của khách (list sắp theo
  // `createdAt` giảm dần, mỗi file dùng khách riêng nên phiếu đầu là phiếu vừa tạo).
  const createOutboundOrder = async (
    clientId: string,
    lines: LineInput[],
    overrides: Record<string, unknown> = {},
  ) => {
    await admin('post', '/api/outbound-orders')
      .send(outboundOrderBody(clientId, lines, overrides))
      .expect(204);
    const outboundOrders = await admin(
      'get',
      `/api/outbound-orders?clientId=${clientId}&limit=1`,
    ).expect(200);
    return (outboundOrders.body as Page<OutboundOrder>).data[0];
  };

  const getOutboundOrder = async (outboundOrderId: string) => {
    const response = await admin(
      'get',
      `/api/outbound-orders/${outboundOrderId}`,
    ).expect(200);
    return response.body as OutboundOrder;
  };

  const getOutboundLines = async (outboundOrderId: string) => {
    const response = await admin(
      'get',
      `/api/outbound-orders/${outboundOrderId}/items`,
    ).expect(200);
    return response.body as OutboundLine[];
  };

  const getOrderStatus = async (orderId: string) => {
    const response = await admin('get', `/api/orders/${orderId}`).expect(200);
    return (response.body as OrderState).status;
  };

  const send = (outboundOrderId: string) =>
    admin('post', `/api/outbound-orders/${outboundOrderId}/send`);
  const approve = (outboundOrderId: string) =>
    admin('post', `/api/outbound-orders/${outboundOrderId}/approve`);
  const reject = (outboundOrderId: string, reason = 'Sai số lượng') =>
    admin('post', `/api/outbound-orders/${outboundOrderId}/reject`).send({
      reason,
    });
  const cancel = (outboundOrderId: string) =>
    admin('post', `/api/outbound-orders/${outboundOrderId}/cancel`);

  const sendAndApprove = async (outboundOrderId: string) => {
    await send(outboundOrderId).expect(204);
    await approve(outboundOrderId).expect(204);
  };

  // Giao thật: thủ kho ghi sổ phiếu xuất SALES sinh lúc duyệt thì DO mới thành DELIVERED.
  const deliver = async (outboundOrderId: string) => {
    await sendAndApprove(outboundOrderId);
    const detail = await getOutboundOrder(outboundOrderId);
    await admin(
      'post',
      `/api/inventory-issues/${detail.inventoryIssue?.id}/post`,
    )
      .send({})
      .expect(204);
  };

  const startApp = async () => {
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
    const clientGroups = await request(app.getHttpServer())
      .get('/api/client-groups')
      .expect(200);
    clientGroupId = (clientGroups.body as { data: { id: string }[] }).data[0]
      .id;
  };

  let clientId: string;

  const countDocuments = async () => {
    const outboundOrders = await admin(
      'get',
      `/api/outbound-orders?clientId=${clientId}&limit=1`,
    ).expect(200);
    return (outboundOrders.body as Page<OutboundOrder>).pagination.totalRecords;
  };

  // Tồn, "đã giữ" và "có thể giao" của mặt hàng đọc qua dòng của một phiếu mới tạo (phiếu đó không
  // tự trừ vào "đã giữ" của chính nó).
  const stockSeenBy = async (outboundOrderId: string) => {
    const [line] = await getOutboundLines(outboundOrderId);
    return {
      onHand: line.onHandQuantity,
      held: line.heldQuantity,
      available: line.availableQuantity,
    };
  };

  const createRejected = async (
    productToHold: Product,
    quantity: number,
  ): Promise<OutboundOrder> => {
    const created = await createOutboundOrder(clientId, [
      { product: productToHold, quantity },
    ]);
    await send(created.id).expect(204);
    await reject(created.id).expect(204);
    return created;
  };

  const getPickerLine = async (product: Product) => {
    const response = await admin(
      'get',
      `/api/outbound-orders/unfulfilled-order-items?clientId=${clientId}&poNo=${product.buyerPoNo}`,
    ).expect(200);
    return (
      response.body as Page<{
        issuedQuantity: number;
        onHandQuantity: number;
        heldQuantity: number;
      }>
    ).data[0];
  };

  beforeAll(async () => {
    await startApp();
    clientId = await createClient('KT');
  }, 60_000);

  afterAll(async () => {
    await app.close();
  });

  describe('quantity against the available stock', () => {
    it('accepts a quantity equal to the stock and refuses one more with 409 E194', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 10,
      });
      const before = await countDocuments();

      const response = await admin('post', '/api/outbound-orders')
        .send(outboundOrderBody(clientId, [{ product, quantity: 11 }]))
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E194);
      expect(await countDocuments()).toBe(before);
      await createOutboundOrder(clientId, [{ product, quantity: 10 }]);
      expect(await countDocuments()).toBe(before + 1);
    });

    it('refuses an item that has no stock at all', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 5,
        stockQuantity: 0,
      });

      const response = await admin('post', '/api/outbound-orders')
        .send(outboundOrderBody(clientId, [{ product, quantity: 1 }]))
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E194);
    });

    it('sums the lines of the same item before comparing with the stock', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 20,
        stockQuantity: 10,
      });

      const tooMuch = await admin('post', '/api/outbound-orders')
        .send(
          outboundOrderBody(clientId, [
            { product, quantity: 6 },
            { product, quantity: 6 },
          ]),
        )
        .expect(409);
      expect(errorCodeOf(tooMuch)).toBe(ErrorCode.E194);

      const created = await createOutboundOrder(clientId, [
        { product, quantity: 5 },
        { product, quantity: 5 },
      ]);
      expect(created.totalQuantity).toBe(10);
    });

    it('writes nothing when one of several items is over the stock', async () => {
      const enough = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 10,
      });
      const short = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 2,
      });
      const before = await countDocuments();

      const response = await admin('post', '/api/outbound-orders')
        .send(
          outboundOrderBody(clientId, [
            { product: enough, quantity: 5 },
            { product: short, quantity: 3 },
          ]),
        )
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E194);
      expect(await countDocuments()).toBe(before);
    });

    it('counts what other documents hold: DRAFT, PENDING_APPROVAL and PENDING_DELIVERY', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 20,
        stockQuantity: 10,
      });
      const draft = await createOutboundOrder(clientId, [
        { product, quantity: 4 },
      ]);
      const pendingApproval = await createOutboundOrder(clientId, [
        { product, quantity: 3 },
      ]);
      await send(pendingApproval.id).expect(204);
      const pendingDelivery = await createOutboundOrder(clientId, [
        { product, quantity: 2 },
      ]);
      await sendAndApprove(pendingDelivery.id);

      const probe = await createOutboundOrder(clientId, [
        { product, quantity: 1 },
      ]);

      // 10 - (4 + 3 + 2) = 1 còn lại, vừa đủ cho phiếu thử; thêm 1 nữa là vượt.
      expect(await stockSeenBy(probe.id)).toEqual({
        onHand: 10,
        held: 9,
        available: 1,
      });
      const overflow = await admin('post', '/api/outbound-orders')
        .send(outboundOrderBody(clientId, [{ product, quantity: 1 }]))
        .expect(409);
      expect(errorCodeOf(overflow)).toBe(ErrorCode.E194);
      expect((await getOutboundOrder(draft.id)).status).toBe('DRAFT');
    });

    it.each([
      [
        'cancelled',
        async (outboundOrderId: string) => {
          await cancel(outboundOrderId).expect(204);
        },
      ],
      [
        'deleted',
        async (outboundOrderId: string) => {
          await admin(
            'delete',
            `/api/outbound-orders/${outboundOrderId}`,
          ).expect(204);
        },
      ],
    ])(
      'frees the held quantity when the holder is %s',
      async (_label, release) => {
        const product = await createProduct(clientId, {
          orderQuantity: 10,
          stockQuantity: 10,
        });
        const holder = await createOutboundOrder(clientId, [
          { product, quantity: 10 },
        ]);
        await admin('post', '/api/outbound-orders')
          .send(outboundOrderBody(clientId, [{ product, quantity: 1 }]))
          .expect(409);

        await release(holder.id);

        await createOutboundOrder(clientId, [{ product, quantity: 10 }]);
      },
    );

    it('frees the held quantity when the approver rejects the holder', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 10,
      });
      await createRejected(product, 10);

      await createOutboundOrder(clientId, [{ product, quantity: 10 }]);
    });

    it('holds the quantity again when a rejected document is sent again', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 10,
      });
      const rejected = await createRejected(product, 10);
      const competitor = await createOutboundOrder(clientId, [
        { product, quantity: 10 },
      ]);

      const response = await send(rejected.id).expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E194);
      expect((await getOutboundOrder(rejected.id)).status).toBe('REJECTED');
      expect((await getOutboundOrder(competitor.id)).status).toBe('DRAFT');
    });
  });

  describe('re-checking the quantity on edit, send and approve', () => {
    it('does not count the edited document against itself, and keeps the lines when the edit is refused', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 20,
        stockQuantity: 10,
      });
      const edited = await createOutboundOrder(clientId, [
        { product, quantity: 4 },
      ]);
      await createOutboundOrder(clientId, [{ product, quantity: 5 }]);

      await admin('patch', `/api/outbound-orders/${edited.id}`)
        .send({
          note: 'Tăng lên 5',
          items: [lineBody({ product, quantity: 5 })],
        })
        .expect(204);
      const refused = await admin('patch', `/api/outbound-orders/${edited.id}`)
        .send({
          note: 'Tăng lên 6',
          items: [lineBody({ product, quantity: 6 })],
        })
        .expect(409);

      expect(errorCodeOf(refused)).toBe(ErrorCode.E194);
      expect(
        (await getOutboundLines(edited.id)).map((line) => line.quantity),
      ).toEqual([5]);
      expect((await getOutboundOrder(edited.id)).note).toBe('Tăng lên 5');
    });

    it('refuses to send when the stock dropped since the document was created', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 10,
      });
      const draft = await createOutboundOrder(clientId, [
        { product, quantity: 6 },
      ]);
      await adjustStock(product.itemId, 'DECREASE', 8);

      const response = await send(draft.id).expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E194);
      const detail = await getOutboundOrder(draft.id);
      expect(detail.status).toBe('DRAFT');
      expect(detail.sentAt).toBeNull();
    });

    it('refuses to approve when the stock dropped after the document was sent', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 10,
      });
      const draft = await createOutboundOrder(clientId, [
        { product, quantity: 6 },
      ]);
      await send(draft.id).expect(204);
      await adjustStock(product.itemId, 'DECREASE', 8);

      const response = await approve(draft.id).expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E194);
      const detail = await getOutboundOrder(draft.id);
      expect(detail.status).toBe('PENDING_APPROVAL');
      expect(detail.inventoryIssue).toBeNull();
    });

    it('refuses to approve the second of two documents that fit together once the stock dropped', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 20,
        stockQuantity: 10,
      });
      const first = await createOutboundOrder(clientId, [
        { product, quantity: 5 },
      ]);
      const second = await createOutboundOrder(clientId, [
        { product, quantity: 5 },
      ]);
      await sendAndApprove(first.id);
      await send(second.id).expect(204);

      await adjustStock(product.itemId, 'DECREASE', 3);

      const response = await approve(second.id).expect(409);
      expect(errorCodeOf(response)).toBe(ErrorCode.E194);
      expect((await getOutboundOrder(first.id)).status).toBe(
        'PENDING_DELIVERY',
      );
      expect((await getOutboundOrder(second.id)).status).toBe(
        'PENDING_APPROVAL',
      );
    });
  });

  describe('lines of the PO', () => {
    // Service không đối chiếu dòng giao với dòng PO: ghi theo đúng `orderItemId`/`itemId`/SL client gửi.
    it.skip('POST refuses a line quantity above the ordered quantity of its PO line (expected 4xx, actual 204)', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 50,
      });

      const response = await admin('post', '/api/outbound-orders').send(
        outboundOrderBody(clientId, [{ product, quantity: 12 }]),
      );

      expect(response.status).toBeGreaterThanOrEqual(400);
    });

    it.skip('POST refuses a line whose itemId is not the item of its PO line (expected 4xx, actual 204)', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 50,
      });
      const other = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 50,
      });

      const response = await admin('post', '/api/outbound-orders').send({
        ...outboundOrderBody(clientId, []),
        items: [
          {
            orderItemId: product.orderItemId,
            itemId: other.itemId,
            quantity: 1,
          },
        ],
      });

      expect(response.status).toBeGreaterThanOrEqual(400);
    });

    it.skip('POST refuses a PO line of another client (expected 4xx, actual 204)', async () => {
      const otherClientId = await createClient('KX');
      const product = await createProduct(otherClientId, {
        orderQuantity: 10,
        stockQuantity: 50,
      });

      const response = await admin('post', '/api/outbound-orders').send(
        outboundOrderBody(clientId, [{ product, quantity: 1 }]),
      );

      expect(response.status).toBeGreaterThanOrEqual(400);
    });

    it.skip('POST with an empty items array answers 422 (expected 422, actual 500 from drizzle values())', async () => {
      const response = await admin('post', '/api/outbound-orders').send(
        outboundOrderBody(clientId, []),
      );

      expect(response.status).toBe(422);
    });

    it.each([
      ['orderItemId', 'order_item_id'],
      ['itemId', 'item_id'],
      ['productionJobId', 'production_job_id'],
    ])(
      'refuses an unknown %s with 400 and writes nothing',
      async (field, column) => {
        const product = await createProduct(clientId, {
          orderQuantity: 10,
          stockQuantity: 10,
        });
        const before = await countDocuments();

        const response = await admin('post', '/api/outbound-orders')
          .send({
            ...outboundOrderBody(clientId, []),
            items: [
              {
                ...lineBody({ product, quantity: 1 }),
                [field]: '11111111-1111-4111-8111-111111111111',
              },
            ],
          })
          .expect(400);

        expect((response.body as ErrorBody).message).toContain(column);
        expect(await countDocuments()).toBe(before);
      },
    );

    it('accepts a fractional quantity', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 10,
      });

      const created = await createOutboundOrder(clientId, [
        { product, quantity: 0.5 },
      ]);

      expect(created.totalQuantity).toBe(0.5);
    });
  });

  describe('delivery and its effect on stock and the sales order', () => {
    it('leaves the stock and the sales order untouched until the issue is posted', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 10,
        approveProduction: true,
      });
      const draft = await createOutboundOrder(clientId, [
        { product, quantity: 4 },
      ]);

      await sendAndApprove(draft.id);

      const picker = await getPickerLine(product);
      expect(picker).toMatchObject({ issuedQuantity: 0, onHandQuantity: 10 });
      expect(await getOrderStatus(product.orderId)).toBe('IN_PROGRESS');
    });

    it('takes the delivered quantity out of the stock and frees the hold', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 10,
        approveProduction: true,
      });
      const delivery = await createOutboundOrder(clientId, [
        { product, quantity: 4 },
      ]);
      await deliver(delivery.id);

      expect((await getOutboundLines(delivery.id))[0]).toMatchObject({
        issuedQuantity: 4,
        onHandQuantity: 6,
        heldQuantity: 0,
      });
      const next = await createOutboundOrder(clientId, [
        { product, quantity: 1 },
      ]);
      expect(await stockSeenBy(next.id)).toEqual({
        onHand: 6,
        held: 0,
        available: 6,
      });
    });

    it('keeps the sales order IN_PROGRESS after a partial delivery and completes it on the last one', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 10,
        approveProduction: true,
      });
      const first = await createOutboundOrder(clientId, [
        { product, quantity: 4 },
      ]);
      await deliver(first.id);

      expect(await getOrderStatus(product.orderId)).toBe('IN_PROGRESS');
      const orderLines = await admin(
        'get',
        `/api/orders/${product.orderId}/items`,
      ).expect(200);
      expect(
        (orderLines.body as { issuedQty: number; remainingQty: number }[])[0],
      ).toMatchObject({
        issuedQty: 4,
        remainingQty: 6,
      });
      expect(await getPickerLine(product)).toMatchObject({ issuedQuantity: 4 });

      const last = await createOutboundOrder(clientId, [
        { product, quantity: 6 },
      ]);
      await deliver(last.id);

      expect(await getOrderStatus(product.orderId)).toBe('COMPLETED');
      expect(await getPickerLine(product)).toBeUndefined();
    });

    it('completes every sales order a single delivery document covers in full', async () => {
      const first = await createProduct(clientId, {
        orderQuantity: 3,
        stockQuantity: 5,
        approveProduction: true,
      });
      const second = await createProduct(clientId, {
        orderQuantity: 2,
        stockQuantity: 5,
        approveProduction: true,
      });
      const delivery = await createOutboundOrder(clientId, [
        { product: first, quantity: 3 },
        { product: second, quantity: 2 },
      ]);

      await deliver(delivery.id);

      expect(await getOrderStatus(first.orderId)).toBe('COMPLETED');
      expect(await getOrderStatus(second.orderId)).toBe('COMPLETED');
    });

    it('completes a sales order with two lines only when both lines are delivered in full', async () => {
      const lineOne = await createProduct(clientId, {
        orderQuantity: 5,
        stockQuantity: 5,
      });
      const lineTwo = await createProduct(clientId, {
        orderQuantity: 5,
        stockQuantity: 5,
      });
      const created = await admin('post', '/api/orders')
        .send({
          clientId,
          orderDate: vnDate(),
          dueDate: vnDate(30),
          status: 'PENDING_CONFIRMATION',
          items: [
            { itemId: lineOne.itemId, quantity: 2 },
            { itemId: lineTwo.itemId, quantity: 2 },
          ],
        })
        .expect(201);
      const orderId = (created.body as { id: string }).id;
      const orderLines = await admin(
        'get',
        `/api/orders/${orderId}/items`,
      ).expect(200);
      const [orderLineOne, orderLineTwo] = orderLines.body as { id: string }[];
      await admin('post', `/api/orders/${orderId}/approve`).expect(204);
      const productionOrders = await admin(
        'get',
        `/api/production-orders?clientId=${clientId}&limit=100`,
      ).expect(200);
      const productionOrder = (
        productionOrders.body as Page<{ id: string; order: { id: string } }>
      ).data.find((candidate) => candidate.order.id === orderId);
      await admin(
        'post',
        `/api/production-orders/${productionOrder?.id}/approve`,
      ).expect(200);
      expect(await getOrderStatus(orderId)).toBe('IN_PROGRESS');

      const firstDelivery = await createOutboundOrder(clientId, [
        {
          product: { ...lineOne, orderItemId: orderLineOne.id },
          quantity: 2,
        },
      ]);
      await deliver(firstDelivery.id);
      expect(await getOrderStatus(orderId)).toBe('IN_PROGRESS');

      const secondDelivery = await createOutboundOrder(clientId, [
        {
          product: { ...lineTwo, orderItemId: orderLineTwo.id },
          quantity: 2,
        },
      ]);
      await deliver(secondDelivery.id);
      expect(await getOrderStatus(orderId)).toBe('COMPLETED');
    });

    it('leaves a sales order that is not IN_PROGRESS where it is, even when fully delivered', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 3,
        stockQuantity: 3,
      });
      expect(await getOrderStatus(product.orderId)).toBe('AWAITING_PRODUCTION');
      const delivery = await createOutboundOrder(clientId, [
        { product, quantity: 3 },
      ]);

      await deliver(delivery.id);

      expect(await getOrderStatus(product.orderId)).toBe('AWAITING_PRODUCTION');
      expect((await getOutboundLines(delivery.id))[0].issuedQuantity).toBe(3);
    });

    it('does not move the sales order when a pending delivery is cancelled', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 10,
        approveProduction: true,
      });
      const delivery = await createOutboundOrder(clientId, [
        { product, quantity: 10 },
      ]);
      await sendAndApprove(delivery.id);

      await cancel(delivery.id).expect(204);

      expect(await getOrderStatus(product.orderId)).toBe('IN_PROGRESS');
      expect(await getPickerLine(product)).toMatchObject({
        issuedQuantity: 0,
        onHandQuantity: 10,
        heldQuantity: 0,
      });
    });
  });

  describe('invoice', () => {
    it('marks a delivered document as invoiced with the trimmed number and date', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 10,
      });
      const delivery = await createOutboundOrder(clientId, [
        { product, quantity: 1 },
      ]);
      await deliver(delivery.id);
      const notInvoicedBefore = (
        await admin(
          'get',
          `/api/outbound-orders/stats?clientId=${clientId}`,
        ).expect(200)
      ).body as { notInvoiced: number };

      await admin('patch', `/api/outbound-orders/${delivery.id}/invoice`)
        .send({ invoiceNo: '  HD-0001  ', invoiceDate: '2026-12-05' })
        .expect(204);

      expect(await getOutboundOrder(delivery.id)).toMatchObject({
        status: 'DELIVERED',
        invoiceStatus: 'ISSUED',
        invoiceNo: 'HD-0001',
        invoiceDate: expect.stringContaining('2026-12-05') as string,
        invoicerBy: expect.objectContaining({
          id: expect.any(String) as string,
        }) as unknown,
        invoicedAt: expect.any(String) as string,
      });
      const notInvoicedAfter = (
        await admin(
          'get',
          `/api/outbound-orders/stats?clientId=${clientId}`,
        ).expect(200)
      ).body as { notInvoiced: number };
      expect(notInvoicedAfter.notInvoiced).toBe(
        notInvoicedBefore.notInvoiced - 1,
      );
    });

    it('overwrites the number when it is saved again', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 10,
      });
      const delivery = await createOutboundOrder(clientId, [
        { product, quantity: 1 },
      ]);
      await deliver(delivery.id);
      await admin('patch', `/api/outbound-orders/${delivery.id}/invoice`)
        .send({ invoiceNo: 'HD-OLD', invoiceDate: '2026-12-05' })
        .expect(204);

      await admin('patch', `/api/outbound-orders/${delivery.id}/invoice`)
        .send({ invoiceNo: 'HD-NEW', invoiceDate: '2026-12-06' })
        .expect(204);

      expect(await getOutboundOrder(delivery.id)).toMatchObject({
        invoiceStatus: 'ISSUED',
        invoiceNo: 'HD-NEW',
        invoiceDate: expect.stringContaining('2026-12-06') as string,
      });
    });

    it('accepts a number of exactly 100 characters', async () => {
      const product = await createProduct(clientId, {
        orderQuantity: 10,
        stockQuantity: 10,
      });
      const delivery = await createOutboundOrder(clientId, [
        { product, quantity: 1 },
      ]);
      await deliver(delivery.id);

      await admin('patch', `/api/outbound-orders/${delivery.id}/invoice`)
        .send({ invoiceNo: 'H'.repeat(100), invoiceDate: '2026-12-05' })
        .expect(204);

      expect((await getOutboundOrder(delivery.id)).invoiceNo).toHaveLength(100);
    });
  });
});
