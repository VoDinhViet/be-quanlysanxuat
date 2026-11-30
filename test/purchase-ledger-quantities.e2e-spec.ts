import { HttpStatus, INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { UnprocessableEntityException } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { GlobalExceptionFilter } from '../src/filters/global-exception.filter';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

type LedgerLine = {
  id: string;
  purchaseRequest: { id: string; code: string };
  item: { id: string; code: string };
  unit: { id: string };
  note: string | null;
  buyerPoNo: string | null;
  requestNote: string | null;
  quantity: number;
  quotedQuantity: number;
  orderedQuantity: number;
  receivedQuantity: number;
  neededDate: string;
  status: string;
};
type LedgerPage = {
  data: LedgerLine[];
  pagination: { totalRecords: number; totalPages: number };
};
type Page<T> = { data: T[] };
type PurchaseRequestListItem = { id: string; code: string; note: string };
type QuotationListItem = { id: string; note: string | null };
type QuotationComparisonLine = {
  id: string;
  item: { id: string };
  suppliers: { id: string }[];
};
type PurchaseOrderDetail = {
  id: string;
  code: string;
  items: { id: string; purchaseRequestItem: { id: string } }[];
};

// Dòng sổ cái = dòng đề xuất đã duyệt; trạng thái suy ra từ SL báo giá, đặt, nhập.
describe('Purchase ledger quantities (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let supplierId: string;
  let departmentId: string;
  let itemAId: string;
  let itemBId: string;
  let itemDId: string;
  const codeSuffix = Date.now().toString(36).toUpperCase();
  let counter = 0;
  const nextName = (prefix: string) => `${prefix}${codeSuffix}${++counter}`;

  const lineIds: Record<string, string> = {};
  let purchaseRequest1: PurchaseRequestListItem;
  let purchaseRequest2: PurchaseRequestListItem;
  let purchaseRequest3: PurchaseRequestListItem;
  let purchaseRequest4: PurchaseRequestListItem;

  const authorized = (
    token: string,
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
  const asAdmin = (method: 'get' | 'post' | 'patch' | 'delete', path: string) =>
    authorized(adminToken, method, path);

  const readLedger = async (query: Record<string, string | number>) =>
    (
      await asAdmin('get', '/api/purchase-ledger')
        .query({ limit: 50, ...query })
        .expect(200)
    ).body as LedgerPage;

  // Mọi lần đọc đều khoá bằng `q` theo hậu tố của file này để không lẫn dữ liệu agent khác.
  const readMyLedger = (query: Record<string, string | number> = {}) =>
    readLedger({ q: codeSuffix, ...query });

  const lineOf = (page: LedgerPage, requestCode: string, itemCode: string) =>
    page.data.find(
      (line) =>
        line.purchaseRequest.code === requestCode &&
        line.item.code === itemCode,
    );

  const createItem = async (code: string) => {
    const units = (await asAdmin('get', '/api/units').expect(200)).body as {
      id: string;
    }[];
    await asAdmin('post', '/api/items')
      .send({
        code,
        name: `Vật tư sổ mua ${code}`,
        type: 'DIRECT',
        unitId: units[0].id,
      })
      .expect(204);
    const found = (await asAdmin('get', `/api/items?q=${code}`).expect(200))
      .body as Page<{ id: string }>;
    return found.data[0].id;
  };

  const createPurchaseRequest = async (
    token: string,
    neededDate: string,
    lines: { itemId: string; quantity: number }[],
  ) => {
    const note = nextName('Lý do ');
    await authorized(token, 'post', '/api/purchase-requests')
      .send({ neededDate, departmentId, note, items: lines })
      .expect(204);
    const found = (
      await asAdmin('get', '/api/purchase-requests')
        .query({ limit: 50, directKeyword: codeSuffix })
        .expect(200)
    ).body as Page<PurchaseRequestListItem>;
    return found.data.find((purchaseRequest) => purchaseRequest.note === note)!;
  };

  const approvePurchaseRequest = async (
    purchaseRequestId: string,
    creatorToken = adminToken,
  ) => {
    await authorized(
      creatorToken,
      'post',
      `/api/purchase-requests/${purchaseRequestId}/send`,
    ).expect(204);
    await asAdmin(
      'post',
      `/api/purchase-requests/${purchaseRequestId}/approve`,
    ).expect(204);
  };

  const readRequestLineIds = async (purchaseRequestId: string) => {
    const detail = (
      await asAdmin(
        'get',
        `/api/purchase-requests/${purchaseRequestId}`,
      ).expect(200)
    ).body as { items: { id: string; item: { id: string } }[] };
    return new Map(detail.items.map((line) => [line.item.id, line.id]));
  };

  const createQuotation = async (
    allocationsByItemId: Record<string, { lineId: string; quantity: number }[]>,
  ) => {
    const note = nextName('RFQ ');
    await asAdmin('post', '/api/purchase-quotations')
      .send({
        note,
        items: Object.entries(allocationsByItemId).map(
          ([itemId, allocations]) => ({
            itemId,
            allocations: allocations.map((allocation) => ({
              purchaseRequestItemId: allocation.lineId,
              quantity: allocation.quantity,
            })),
            suppliers: [{ supplierId, unitPrice: 1000 }],
          }),
        ),
      })
      .expect(204);
    const found = (
      await asAdmin('get', '/api/purchase-quotations')
        .query({ limit: 50, q: codeSuffix })
        .expect(200)
    ).body as Page<QuotationListItem>;
    return found.data.find((quotation) => quotation.note === note)!.id;
  };

  const sendAndApproveQuotation = async (quotationId: string) => {
    await asAdmin(
      'post',
      `/api/purchase-quotations/${quotationId}/send`,
    ).expect(204);
    const comparison = (
      await asAdmin(
        'get',
        `/api/purchase-quotations/${quotationId}/comparison`,
      ).expect(200)
    ).body as QuotationComparisonLine[];
    await asAdmin('post', `/api/purchase-quotations/${quotationId}/approve`)
      .send({
        selectedSuppliers: comparison.map((line) => ({
          quotationItemId: line.id,
          quotationItemSupplierId: line.suppliers[0].id,
        })),
      })
      .expect(204);
    const orders = (
      await asAdmin('get', '/api/purchase-orders')
        .query({ quotationId })
        .expect(200)
    ).body as Page<{ id: string }>;
    return (
      await asAdmin('get', `/api/purchase-orders/${orders.data[0].id}`).expect(
        200,
      )
    ).body as PurchaseOrderDetail;
  };

  const confirmPurchaseOrder = async (purchaseOrderId: string) => {
    await asAdmin('patch', `/api/purchase-orders/${purchaseOrderId}`)
      .send({ expectedDate: '2027-02-01', paymentTerm: 'NET_30' })
      .expect(204);
    await asAdmin(
      'post',
      `/api/purchase-orders/${purchaseOrderId}/confirm`,
    ).expect(204);
  };

  const createReceipt = async (
    purchaseOrder: PurchaseOrderDetail,
    lines: { itemId: string; requestLineId: string; quantity: number }[],
    requiresIqc = false,
  ) => {
    const response = await asAdmin('post', '/api/inventory-receipts')
      .send({
        receiptType: 'PURCHASE',
        receiptDate: '2026-11-30',
        supplierId,
        requiresIqc,
        items: lines.map((line) => ({
          itemId: line.itemId,
          quantity: line.quantity,
          purchaseOrderItemId: purchaseOrder.items.find(
            (orderLine) =>
              orderLine.purchaseRequestItem.id === line.requestLineId,
          )!.id,
        })),
      })
      .expect(201);
    return (response.body as { id: string }).id;
  };

  const postReceipt = async (receiptId: string) => {
    await asAdmin(
      'post',
      `/api/inventory-receipts/${receiptId}/confirm`,
    ).expect(204);
    await asAdmin('post', `/api/inventory-receipts/${receiptId}/post`)
      .send({})
      .expect(204);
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

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: '123456' })
      .expect(200);
    adminToken = (login.body as { accessToken: string }).accessToken;
    const profile = (await asAdmin('get', '/api/users/me').expect(200))
      .body as { userId: string; departmentId: string };
    departmentId = profile.departmentId;
    const suppliers = (
      await asAdmin('get', '/api/suppliers?limit=1').expect(200)
    ).body as Page<{ id: string }>;
    supplierId = suppliers.data[0].id;

    itemAId = await createItem(`LGA${codeSuffix}`);
    itemBId = await createItem(`LGB${codeSuffix}`);
    itemDId = await createItem(`LGD${codeSuffix}`);

    purchaseRequest1 = await createPurchaseRequest(adminToken, '2026-12-15', [
      { itemId: itemAId, quantity: 10 },
      { itemId: itemBId, quantity: 5 },
    ]);
    purchaseRequest2 = await createPurchaseRequest(adminToken, '2027-01-20', [
      { itemId: itemAId, quantity: 4 },
      { itemId: itemDId, quantity: 1 },
    ]);
    purchaseRequest3 = await createPurchaseRequest(adminToken, '2026-12-20', [
      { itemId: itemAId, quantity: 3 },
    ]);
    purchaseRequest4 = await createPurchaseRequest(adminToken, '2026-12-31', [
      { itemId: itemAId, quantity: 2 },
    ]);
    await approvePurchaseRequest(purchaseRequest1.id);
    await approvePurchaseRequest(purchaseRequest2.id);
    await approvePurchaseRequest(purchaseRequest4.id);

    for (const [key, purchaseRequest] of [
      ['pr1', purchaseRequest1],
      ['pr2', purchaseRequest2],
      ['pr4', purchaseRequest4],
    ] as const) {
      const lineIdByItemId = await readRequestLineIds(purchaseRequest.id);
      for (const [itemId, lineId] of lineIdByItemId) {
        const itemKey =
          itemId === itemAId ? 'A' : itemId === itemBId ? 'B' : 'D';
        lineIds[`${key}${itemKey}`] = lineId;
      }
    }
    // Dòng không mua nữa thì rời sổ cái.
    await asAdmin(
      'patch',
      `/api/purchase-requests/${purchaseRequest2.id}/items/${lineIds.pr2D}/purchasable`,
    )
      .send({ requiresPurchase: false })
      .expect(204);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('which lines appear', () => {
    it('lists only lines of approved requests that are still purchasable', async () => {
      const ledger = await readMyLedger();

      const requestCodes = ledger.data.map((line) => line.purchaseRequest.code);
      expect(requestCodes).toEqual(
        expect.arrayContaining([
          purchaseRequest1.code,
          purchaseRequest2.code,
          purchaseRequest4.code,
        ]),
      );
      expect(requestCodes).not.toContain(purchaseRequest3.code);
      expect(
        ledger.data.find((line) => line.item.id === itemDId),
      ).toBeUndefined();
      expect(ledger.pagination.totalRecords).toBe(4);
    });

    it('starts every line at waiting to purchase with zero quantities', async () => {
      const ledger = await readMyLedger({ itemId: itemAId });

      expect(ledger.data).toHaveLength(3);
      for (const line of ledger.data) {
        expect(line).toMatchObject({
          status: 'WAITING_TO_PURCHASE',
          quotedQuantity: 0,
          orderedQuantity: 0,
          receivedQuantity: 0,
          buyerPoNo: null,
        });
      }
      const line = lineOf(ledger, purchaseRequest1.code, `LGA${codeSuffix}`)!;
      expect(line).toMatchObject({
        id: lineIds.pr1A,
        quantity: 10,
        requestNote: purchaseRequest1.note,
      });
    });

    it('leaves out a request that was never approved', async () => {
      const ledger = await readMyLedger({
        purchaseRequestId: purchaseRequest3.id,
      });

      expect(ledger.data).toHaveLength(0);
    });
  });

  describe('quoted, ordered and received quantities', () => {
    let quotationId: string;
    let purchaseOrder: PurchaseOrderDetail;

    it('counts a draft quotation allocation as quoted and moves the line to quoting', async () => {
      quotationId = await createQuotation({
        [itemAId]: [{ lineId: lineIds.pr1A, quantity: 6 }],
        [itemBId]: [{ lineId: lineIds.pr1B, quantity: 5 }],
      });

      const ledger = await readMyLedger({
        purchaseRequestId: purchaseRequest1.id,
      });

      expect(
        lineOf(ledger, purchaseRequest1.code, `LGA${codeSuffix}`),
      ).toMatchObject({
        status: 'QUOTING',
        quotedQuantity: 6,
        orderedQuantity: 0,
      });
      expect(
        lineOf(ledger, purchaseRequest1.code, `LGB${codeSuffix}`),
      ).toMatchObject({
        status: 'QUOTING',
        quotedQuantity: 5,
      });
      const untouched = await readMyLedger({
        purchaseRequestId: purchaseRequest2.id,
      });
      expect(untouched.data[0].status).toBe('WAITING_TO_PURCHASE');
    });

    it('keeps only lines with quantity left to quote under hasRemainingQuotation', async () => {
      const remaining = await readMyLedger({ hasRemainingQuotation: 'true' });

      const remainingKeys = remaining.data.map((line) => line.id);
      expect(remainingKeys).toContain(lineIds.pr1A);
      expect(remainingKeys).toContain(lineIds.pr2A);
      expect(remainingKeys).toContain(lineIds.pr4A);
      expect(remainingKeys).not.toContain(lineIds.pr1B);
    });

    it('filters by status from the same rules that compute it', async () => {
      const quoting = await readMyLedger({ status: 'QUOTING' });
      const waiting = await readMyLedger({ status: 'WAITING_TO_PURCHASE' });
      const ordered = await readMyLedger({ status: 'ORDERED' });

      expect(quoting.data.map((line) => line.id).sort()).toEqual(
        [lineIds.pr1A, lineIds.pr1B].sort(),
      );
      expect(waiting.data.map((line) => line.id).sort()).toEqual(
        [lineIds.pr2A, lineIds.pr4A].sort(),
      );
      expect(ordered.data).toHaveLength(0);
    });

    it('takes the quoted quantity from the purchase order once the quotation is approved', async () => {
      purchaseOrder = await sendAndApproveQuotation(quotationId);
      const itemALine = purchaseOrder.items.find(
        (orderLine) => orderLine.purchaseRequestItem.id === lineIds.pr1A,
      )!;

      await asAdmin(
        'patch',
        `/api/purchase-orders/${purchaseOrder.id}/items/${itemALine.id}`,
      )
        .send({ quantity: 8, quantityAdjustmentReason: 'NCC chỉ cấp 8' })
        .expect(204);

      const ledger = await readMyLedger({
        purchaseRequestId: purchaseRequest1.id,
      });
      expect(
        lineOf(ledger, purchaseRequest1.code, `LGA${codeSuffix}`),
      ).toMatchObject({
        status: 'QUOTING',
        quotedQuantity: 8,
        orderedQuantity: 0,
      });
    });

    it('counts a purchase order as ordered only after it is confirmed', async () => {
      await confirmPurchaseOrder(purchaseOrder.id);

      const ledger = await readMyLedger({
        purchaseRequestId: purchaseRequest1.id,
      });
      expect(
        lineOf(ledger, purchaseRequest1.code, `LGA${codeSuffix}`),
      ).toMatchObject({
        status: 'ORDERED',
        orderedQuantity: 8,
        receivedQuantity: 0,
      });
      expect(
        lineOf(ledger, purchaseRequest1.code, `LGB${codeSuffix}`),
      ).toMatchObject({
        status: 'ORDERED',
        orderedQuantity: 5,
      });
    });

    it('counts only posted receipts as received and shows receiving until the order is full', async () => {
      const draftReceiptId = await createReceipt(purchaseOrder, [
        { itemId: itemBId, requestLineId: lineIds.pr1B, quantity: 2 },
      ]);
      const stillOrdered = await readMyLedger({ itemId: itemBId });
      expect(stillOrdered.data[0]).toMatchObject({
        status: 'ORDERED',
        receivedQuantity: 0,
      });

      await postReceipt(draftReceiptId);
      const receiving = await readMyLedger({ itemId: itemBId });
      expect(receiving.data[0]).toMatchObject({
        status: 'RECEIVING',
        receivedQuantity: 2,
      });

      await postReceipt(
        await createReceipt(purchaseOrder, [
          { itemId: itemBId, requestLineId: lineIds.pr1B, quantity: 3 },
        ]),
      );
      const completed = await readMyLedger({ itemId: itemBId });
      expect(completed.data[0]).toMatchObject({
        status: 'COMPLETED',
        receivedQuantity: 5,
      });
    });

    it('subtracts the part of a receipt returned to the supplier from the received quantity', async () => {
      const receiptId = await createReceipt(
        purchaseOrder,
        [{ itemId: itemAId, requestLineId: lineIds.pr1A, quantity: 8 }],
        true,
      );
      await asAdmin(
        'post',
        `/api/inventory-receipts/${receiptId}/confirm`,
      ).expect(204);
      const inspections = (
        await asAdmin('get', '/api/iqc').query({ limit: 100 }).expect(200)
      ).body as Page<{
        id: string;
        inventoryReceipt: { id: string } | null;
      }>;
      const inspection = inspections.data.find(
        (candidate) => candidate.inventoryReceipt?.id === receiptId,
      )!;
      await asAdmin('post', `/api/iqc/${inspection.id}/confirm`)
        .send({
          result: 'FAIL',
          disposition: 'SORT',
          sortOkQty: 5,
          sortNgQty: 3,
        })
        .expect(204);
      const confirmedInspection = (
        await asAdmin('get', `/api/iqc/${inspection.id}`).expect(200)
      ).body as { supplierReturn: { id: string } };
      await asAdmin(
        'post',
        `/api/supplier-returns/${confirmedInspection.supplierReturn.id}/post`,
      )
        .send({})
        .expect(204);
      await asAdmin('post', `/api/inventory-receipts/${receiptId}/post`)
        .send({})
        .expect(204);

      const ledger = await readMyLedger({
        itemId: itemAId,
        purchaseRequestId: purchaseRequest1.id,
      });

      expect(ledger.data[0]).toMatchObject({
        status: 'RECEIVING',
        quantity: 10,
        orderedQuantity: 8,
        receivedQuantity: 5,
      });
    });
  });

  describe('requests quoted but never ordered', () => {
    it('gives the quantity back once the purchase order of an approved quotation is cancelled', async () => {
      const quotationId = await createQuotation({
        [itemAId]: [
          { lineId: lineIds.pr2A, quantity: 4 },
          { lineId: lineIds.pr4A, quantity: 2 },
        ],
      });
      const purchaseOrder = await sendAndApproveQuotation(quotationId);
      const quoted = await readMyLedger({ itemId: itemAId });
      expect(
        quoted.data.filter((line) => line.status === 'QUOTING'),
      ).toHaveLength(2);

      await asAdmin('post', `/api/purchase-orders/${purchaseOrder.id}/cancel`)
        .send({ reason: 'Không đặt nữa' })
        .expect(204);

      const afterCancel = await readMyLedger({ itemId: itemAId });
      const waiting = afterCancel.data.filter(
        (line) => line.status === 'WAITING_TO_PURCHASE',
      );
      expect(waiting.map((line) => line.id).sort()).toEqual(
        [lineIds.pr2A, lineIds.pr4A].sort(),
      );
      expect(waiting.every((line) => line.quotedQuantity === 0)).toBe(true);
    });

    it('ignores a rejected quotation', async () => {
      const quotationId = await createQuotation({
        [itemAId]: [{ lineId: lineIds.pr2A, quantity: 4 }],
      });
      await asAdmin(
        'post',
        `/api/purchase-quotations/${quotationId}/send`,
      ).expect(204);
      const sent = await readMyLedger({
        purchaseRequestId: purchaseRequest2.id,
      });
      expect(sent.data[0]).toMatchObject({
        status: 'QUOTING',
        quotedQuantity: 4,
      });

      await asAdmin('post', `/api/purchase-quotations/${quotationId}/reject`)
        .send({ reason: 'Giá cao' })
        .expect(204);

      const rejected = await readMyLedger({
        purchaseRequestId: purchaseRequest2.id,
      });
      expect(rejected.data[0]).toMatchObject({
        status: 'WAITING_TO_PURCHASE',
        quotedQuantity: 0,
      });
    });
  });
});
