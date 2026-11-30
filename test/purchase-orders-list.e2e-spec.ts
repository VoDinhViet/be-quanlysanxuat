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
  purchaseRequestId: string;
  purchaseRequestCode: string;
  purchaseOrders: PurchaseOrder[];
};
type ListedOrder = {
  id: string;
  code: string;
  status: string;
  progress: string;
  itemCount: number;
  totalAmount: number;
  supplier: { id: string };
  purchaseRequests: { id: string; code: string }[];
  createdAt: string;
};
type OrderPage = {
  data: ListedOrder[];
  pagination: {
    limit: number;
    currentPage: number;
    totalRecords: number;
    totalPages: number;
    nextPage?: number;
    previousPage?: number;
  };
};

const DAY_MS = 24 * 60 * 60 * 1000;
const unknownId = '00000000-0000-4000-8000-000000000000';

describe('Purchase orders list and summaries (e2e)', () => {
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
    const [{ id: purchaseRequestId, code: purchaseRequestCode }] = (
      requests.body as Page<{ id: string; code: string }>
    ).data;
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
    return {
      quotationId,
      purchaseRequestId,
      purchaseRequestCode,
      purchaseOrders,
    };
  };

  const vnDate = (offsetDays = 0) =>
    new Date(Date.now() + 7 * 60 * 60 * 1000 + offsetDays * DAY_MS)
      .toISOString()
      .slice(0, 10);

  const createSupplier = async (label: string) => {
    const code = nextName(label);
    const created = await admin('post', '/api/suppliers')
      .send({
        code,
        name: `NCC đơn mua ${code}`,
        type: 'COMPANY',
        address: 'Địa chỉ thử',
      })
      .expect(201);
    return (created.body as { id: string }).id;
  };

  const confirmOrder = async (purchaseOrderId: string) => {
    await admin('patch', `/api/purchase-orders/${purchaseOrderId}`)
      .send({ expectedDate: '2026-12-30', paymentTerm: 'NET_30' })
      .expect(204);
    await admin(
      'post',
      `/api/purchase-orders/${purchaseOrderId}/confirm`,
    ).expect(204);
  };

  const receive = async (purchaseOrder: PurchaseOrder, quantity: number) => {
    const created = await admin('post', '/api/inventory-receipts')
      .send({
        receiptType: 'PURCHASE',
        receiptDate: vnDate(),
        supplierId: purchaseOrder.supplier.id,
        items: [
          {
            itemId: purchaseOrder.items[0].purchaseRequestItem.item.id,
            purchaseOrderItemId: purchaseOrder.items[0].id,
            quantity,
          },
        ],
      })
      .expect(201);
    const { id: receiptId } = created.body as { id: string };
    await admin('post', `/api/inventory-receipts/${receiptId}/confirm`).expect(
      204,
    );
    await admin('post', `/api/inventory-receipts/${receiptId}/post`).expect(
      204,
    );
  };

  const listOrders = async (query: string) =>
    (await admin('get', `/api/purchase-orders?${query}`).expect(200))
      .body as OrderPage;
  const idsOf = (page: OrderPage) =>
    page.data.map((listedOrder) => listedOrder.id).sort();
  const sortedIds = (...orders: PurchaseOrder[]) =>
    orders.map((order) => order.id).sort();

  // Mọi đơn của file này mang vật tư `VTPO<hậu tố>`; lọc bằng `q` này (hoặc NCC riêng) để dữ liệu
  // của file khác không lẫn vào.
  let ownQuery: string;
  let firstSupplierId: string;
  let secondSupplierId: string;
  let chain: ChainFixture;
  let pendingOrder: PurchaseOrder;
  let orderedOrder: PurchaseOrder;
  let completedOrder: PurchaseOrder;
  let receivingOrder: PurchaseOrder;
  let cancelledOrder: PurchaseOrder;
  let completedChain: ChainFixture;
  let cancelledChain: ChainFixture;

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

    // NCC riêng của file để lọc theo NCC và cộng giá trị theo NCC cho ra số đúng.
    firstSupplierId = await createSupplier('NCCA');
    secondSupplierId = await createSupplier('NCCB');
    supplierIds = [firstSupplierId, secondSupplierId];
    ownQuery = `VTPO${codeSuffix}`;

    chain = await createChain([
      { supplierNumber: 0, quantity: 10, unitPrice: 1000, leadTimeDays: 3 },
      { supplierNumber: 1, quantity: 4, unitPrice: 500, leadTimeDays: 7 },
    ]);
    completedChain = await createChain([
      { supplierNumber: 0, quantity: 6, unitPrice: 200 },
    ]);
    const receivingChain = await createChain([
      { supplierNumber: 0, quantity: 10, unitPrice: 100 },
    ]);
    cancelledChain = await createChain([
      { supplierNumber: 1, quantity: 2, unitPrice: 50 },
    ]);
    const [firstOfChain, secondOfChain] = chain.purchaseOrders;
    orderedOrder =
      firstOfChain.supplier.id === firstSupplierId
        ? firstOfChain
        : secondOfChain;
    pendingOrder =
      firstOfChain.supplier.id === firstSupplierId
        ? secondOfChain
        : firstOfChain;
    [completedOrder] = completedChain.purchaseOrders;
    [receivingOrder] = receivingChain.purchaseOrders;
    [cancelledOrder] = cancelledChain.purchaseOrders;

    await confirmOrder(orderedOrder.id);
    await confirmOrder(completedOrder.id);
    await receive(completedOrder, 6);
    await confirmOrder(receivingOrder.id);
    await receive(receivingOrder, 4);
    await admin('post', `/api/purchase-orders/${cancelledOrder.id}/cancel`)
      .send({ reason: 'Huỷ để thử lọc' })
      .expect(204);
    await admin('patch', `/api/purchase-orders/${pendingOrder.id}`)
      .send({ vatPercent: 10, otherCost: 100, note: 'Ghi chú đơn chờ' })
      .expect(204);
    await admin(
      'patch',
      `/api/purchase-requests/${chain.purchaseRequestId}/note`,
    )
      .send({ note: 'Ghi chú đề xuất nguồn' })
      .expect(204);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('search', () => {
    it('finds all five orders of this file by the item code prefix', async () => {
      const page = await listOrders(`q=${ownQuery}`);

      expect(page.pagination.totalRecords).toBe(5);
      expect(idsOf(page)).toEqual(
        sortedIds(
          pendingOrder,
          orderedOrder,
          completedOrder,
          receivingOrder,
          cancelledOrder,
        ),
      );
    });

    it('finds an order by its own code, ignoring case', async () => {
      const page = await listOrders(`q=${orderedOrder.code.toLowerCase()}`);

      expect(idsOf(page)).toEqual([orderedOrder.id]);
    });

    it('finds the orders of a purchase request by its code', async () => {
      const page = await listOrders(`q=${chain.purchaseRequestCode}`);

      expect(idsOf(page)).toEqual(sortedIds(pendingOrder, orderedOrder));
    });

    it('matches an item name without accents', async () => {
      const page = await listOrders(
        `q=${encodeURIComponent(`Vat tu ${ownQuery}`)}`,
      );

      expect(page.pagination.totalRecords).toBe(5);
    });

    it('returns nothing for a keyword that matches no order', async () => {
      const page = await listOrders('q=zzz-no-such-order-zzz');

      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBe(0);
    });

    it('narrows to the lines whose item matches directKeyword', async () => {
      const [line] = completedOrder.items;
      const itemCode = (
        await admin(
          'get',
          `/api/items/${line.purchaseRequestItem.item.id}`,
        ).expect(200)
      ).body as { code: string };

      const page = await listOrders(`directKeyword=${itemCode.code}`);

      expect(idsOf(page)).toEqual([completedOrder.id]);
    });
  });

  describe('filters', () => {
    it.each([
      ['PENDING_CONFIRMATION', () => [pendingOrder]],
      ['ORDERED', () => [orderedOrder, completedOrder, receivingOrder]],
      ['CANCELLED', () => [cancelledOrder]],
    ])('filters by the status %s', async (status, expectedOrders) => {
      const page = await listOrders(`q=${ownQuery}&status=${status}`);

      expect(idsOf(page)).toEqual(sortedIds(...expectedOrders()));
    });

    it.each([
      ['PENDING_CONFIRMATION', () => [pendingOrder]],
      ['ORDERED', () => [orderedOrder]],
      ['RECEIVING', () => [receivingOrder]],
      ['COMPLETED', () => [completedOrder]],
      ['CANCELLED', () => [cancelledOrder]],
    ])('filters by the progress %s', async (progress, expectedOrders) => {
      const page = await listOrders(`q=${ownQuery}&progress=${progress}`);

      expect(idsOf(page)).toEqual(sortedIds(...expectedOrders()));
      expect(page.data.every((order) => order.progress === progress)).toBe(
        true,
      );
    });

    it('keeps only the orders with goods still to receive when hasRemainingReceipt is true', async () => {
      const page = await listOrders(`q=${ownQuery}&hasRemainingReceipt=true`);

      expect(idsOf(page)).toEqual(sortedIds(orderedOrder, receivingOrder));
    });

    it('does not filter when hasRemainingReceipt is false', async () => {
      const page = await listOrders(`q=${ownQuery}&hasRemainingReceipt=false`);

      expect(page.pagination.totalRecords).toBe(5);
    });

    it('filters by supplier', async () => {
      const first = await listOrders(`supplierId=${firstSupplierId}`);
      const second = await listOrders(`supplierId=${secondSupplierId}`);

      expect(idsOf(first)).toEqual(
        sortedIds(orderedOrder, completedOrder, receivingOrder),
      );
      expect(idsOf(second)).toEqual(sortedIds(pendingOrder, cancelledOrder));
    });

    it('filters by the quotation that produced the orders', async () => {
      const page = await listOrders(`quotationId=${chain.quotationId}`);

      expect(idsOf(page)).toEqual(sortedIds(pendingOrder, orderedOrder));
    });

    it('filters by the purchase request behind the lines', async () => {
      const page = await listOrders(
        `purchaseRequestId=${completedChain.purchaseRequestId}`,
      );

      expect(idsOf(page)).toEqual([completedOrder.id]);
    });

    it('combines filters with AND', async () => {
      const page = await listOrders(
        `supplierId=${firstSupplierId}&status=ORDERED&progress=RECEIVING`,
      );

      expect(idsOf(page)).toEqual([receivingOrder.id]);
    });

    it('includes both ends of an order date range', async () => {
      const today = vnDate();

      const page = await listOrders(
        `q=${ownQuery}&startDate=${today}&endDate=${today}`,
      );

      expect(page.pagination.totalRecords).toBe(5);
    });

    it('leaves out the orders before the start date and after the end date', async () => {
      const afterToday = await listOrders(
        `q=${ownQuery}&startDate=${vnDate(1)}`,
      );
      const beforeToday = await listOrders(
        `q=${ownQuery}&endDate=${vnDate(-1)}`,
      );

      expect(afterToday.data).toEqual([]);
      expect(beforeToday.data).toEqual([]);
    });
  });

  describe('list rows', () => {
    it('counts the lines and totals the amount with VAT and other cost', async () => {
      const page = await listOrders(`supplierId=${secondSupplierId}`);
      const listedPending = page.data.find(
        (order) => order.id === pendingOrder.id,
      )!;

      // 4 x 500 = 2000, VAT 10% = 200, chi phí khác 100.
      expect(listedPending).toMatchObject({
        itemCount: 1,
        totalAmount: 2300,
        status: 'PENDING_CONFIRMATION',
        progress: 'PENDING_CONFIRMATION',
      });
      expect((await readPurchaseOrder(pendingOrder.id)).totalAmount).toBe(2300);
    });

    it('names the purchase request each order draws from', async () => {
      const page = await listOrders(`quotationId=${chain.quotationId}`);

      for (const listedOrder of page.data) {
        expect(listedOrder.purchaseRequests).toEqual([
          { id: chain.purchaseRequestId, code: chain.purchaseRequestCode },
        ]);
      }
    });

    it('derives the progress from the posted receipts', async () => {
      const page = await listOrders(`q=${ownQuery}`);
      const progressById = new Map(
        page.data.map((listedOrder) => [listedOrder.id, listedOrder.progress]),
      );

      expect(progressById.get(receivingOrder.id)).toBe('RECEIVING');
      expect(progressById.get(completedOrder.id)).toBe('COMPLETED');
      expect(progressById.get(orderedOrder.id)).toBe('ORDERED');
    });
  });

  describe('pagination and order', () => {
    it('walks the pages with no overlap and reports the page links', async () => {
      const first = await listOrders(
        `supplierId=${firstSupplierId}&limit=2&page=1`,
      );
      const second = await listOrders(
        `supplierId=${firstSupplierId}&limit=2&page=2`,
      );

      expect(first.data).toHaveLength(2);
      expect(second.data).toHaveLength(1);
      expect(first.pagination).toMatchObject({
        limit: 2,
        currentPage: 1,
        totalRecords: 3,
        totalPages: 2,
        nextPage: 2,
      });
      expect(second.pagination).toMatchObject({
        currentPage: 2,
        totalRecords: 3,
        previousPage: 1,
      });
      expect(new Set([...idsOf(first), ...idsOf(second)]).size).toBe(3);
    });

    it('answers an empty page beyond the last one while still counting every record', async () => {
      const page = await listOrders(
        `supplierId=${firstSupplierId}&limit=2&page=9`,
      );

      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBe(3);
    });

    it('lists the newest order first', async () => {
      const page = await listOrders(`q=${ownQuery}`);

      const createdTimes = page.data.map((order) =>
        Date.parse(order.createdAt),
      );
      expect(createdTimes).toEqual([...createdTimes].sort((a, b) => b - a));
    });
  });

  describe('invalid queries', () => {
    it.each([
      ['an unknown status', 'status=DONE'],
      ['an unknown progress', 'progress=HALF'],
      ['a supplier id that is not a UUID', 'supplierId=abc'],
      ['a quotation id that is not a UUID', 'quotationId=abc'],
      ['a purchase request id that is not a UUID', 'purchaseRequestId=abc'],
      ['a start date that is not a date', 'startDate=yesterday'],
      ['a limit of 0', 'limit=0'],
      ['a page of 0', 'page=0'],
    ])('answers 422 to %s', async (_label, query) => {
      await admin('get', `/api/purchase-orders?${query}`).expect(422);
    });
  });

  describe('value per supplier', () => {
    // Giá trị là Σ SL tính tiền x đơn giá của dòng, chưa VAT và chi phí khác.
    const summaryQuery = (extra = '') =>
      `/api/purchase-orders/supplier-value-summary?startDate=${vnDate()}&limit=50${extra}`;
    const summaryOf = async (path: string) => {
      const response = await admin('get', path).expect(200);
      return response.body as {
        supplierId: string;
        supplierName: string;
        totalValue: number;
        orderCount: number;
      }[];
    };

    it('adds up the ORDERED orders of each supplier by default', async () => {
      const summary = await summaryOf(summaryQuery());

      // NCC thứ nhất: 10 x 1000 + 6 x 200 + 10 x 100 = 12200 trên 3 đơn; NCC thứ hai chưa có đơn đã đặt.
      expect(
        summary.find((entry) => entry.supplierId === firstSupplierId),
      ).toMatchObject({ totalValue: 12200, orderCount: 3 });
      expect(
        summary.find((entry) => entry.supplierId === secondSupplierId),
      ).toBeUndefined();
    });

    it('sums another status when asked, without VAT or other cost', async () => {
      const pending = await summaryOf(
        summaryQuery('&status=PENDING_CONFIRMATION'),
      );
      const cancelled = await summaryOf(summaryQuery('&status=CANCELLED'));

      expect(
        pending.find((entry) => entry.supplierId === secondSupplierId),
      ).toMatchObject({ totalValue: 2000, orderCount: 1 });
      expect(
        cancelled.find((entry) => entry.supplierId === secondSupplierId),
      ).toMatchObject({ totalValue: 100, orderCount: 1 });
    });

    it('puts the supplier with the larger value first', async () => {
      const summary = await summaryOf(summaryQuery());

      const values = summary.map((entry) => entry.totalValue);
      expect(values).toEqual([...values].sort((a, b) => b - a));
    });

    it('leaves out orders dated outside the range', async () => {
      const summary = await summaryOf(
        `/api/purchase-orders/supplier-value-summary?startDate=${vnDate(1)}&limit=50`,
      );

      expect(
        summary.find((entry) => entry.supplierId === firstSupplierId),
      ).toBeUndefined();
    });

    it('limits the number of suppliers returned', async () => {
      const summary = await summaryOf(
        '/api/purchase-orders/supplier-value-summary?limit=1',
      );

      expect(summary.length).toBeLessThanOrEqual(1);
    });

    it.each([
      [
        'an end date before the start date',
        'startDate=2026-11-30&endDate=2026-11-01',
      ],
      ['a date that is not on the calendar', 'startDate=2026-02-30'],
      ['a date with the wrong format', 'startDate=30-11-2026'],
      ['an unknown status', 'status=DONE'],
      ['a limit of 0', 'limit=0'],
      ['a limit over 50', 'limit=51'],
    ])('answers 422 to %s', async (_label, query) => {
      await admin(
        'get',
        `/api/purchase-orders/supplier-value-summary?${query}`,
      ).expect(422);
    });
  });

  describe('overdue orders', () => {
    it.each(['limit=0', 'limit=51', 'limit=abc'])(
      'answers 422 to %s',
      async (query) => {
        await admin('get', `/api/purchase-orders/overdue?${query}`).expect(422);
      },
    );

    it('leaves out orders that are not past their expected date', async () => {
      const overdue = await admin(
        'get',
        '/api/purchase-orders/overdue?limit=50',
      ).expect(200);

      const overdueIds = (overdue.body as { id: string }[]).map(
        (entry) => entry.id,
      );
      expect(overdueIds).not.toContain(orderedOrder.id);
      expect(overdueIds).not.toContain(receivingOrder.id);
    });
  });

  describe('PDF and related notes', () => {
    it('answers 404 E121 to the PDF of an unknown order', async () => {
      const response = await admin(
        'get',
        `/api/purchase-orders/${unknownId}/export-pdf`,
      ).expect(404);

      expect(errorCodeOf(response)).toBe(ErrorCode.E121);
    });

    it('answers 400 to the PDF of an id that is not a UUID', async () => {
      await admin('get', '/api/purchase-orders/not-a-uuid/export-pdf').expect(
        400,
      );
    });

    it('gathers the notes of the order and of the purchase request behind it', async () => {
      const response = await admin(
        'get',
        `/api/purchase-orders/${pendingOrder.id}/related-notes`,
      ).expect(200);

      const notes = response.body as {
        purchaseRequests: { id: string; note: string | null }[];
        purchaseOrders: { id: string; note: string | null }[];
        inventoryReceipts: { id: string }[];
      };
      expect(notes.purchaseOrders).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: pendingOrder.id,
            note: 'Ghi chú đơn chờ',
          }),
        ]),
      );
      expect(notes.inventoryReceipts).toEqual([]);
      expect(notes.purchaseRequests).toEqual([
        expect.objectContaining({
          id: chain.purchaseRequestId,
          note: 'Ghi chú đề xuất nguồn',
        }),
      ]);
    });

    // Thiếu bước kiểm PO tồn tại: id không có thật đi qua truy vấn phiếu nhập không điều kiện (`or` của hai
    // mảng rỗng) nên trả 200 kèm ghi chú của mọi phiếu nhập.
    it.todo(
      'GET /api/purchase-orders/:id/related-notes kỳ vọng 404 E121 với id không có thật, thực tế 200 kèm ghi chú của mọi phiếu nhập',
    );
  });
});
