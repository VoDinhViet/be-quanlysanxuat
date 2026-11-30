import {
  HttpStatus,
  INestApplication,
  UnprocessableEntityException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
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
type PurchaseRequestLine = {
  id: string;
  quantity: number;
  cancelledAt: string | null;
  item: { id: string };
};
type PurchaseRequest = {
  id: string;
  code: string;
  note: string | null;
  items: PurchaseRequestLine[];
};
type StuckPurchaseRequest = {
  id: string;
  code: string;
  neededDate: string;
  daysOverdue: number;
  unorderedLineCount: number;
  unorderedQuantity: number;
};
type Quotation = {
  id: string;
  code: string;
  status: string;
  // Dòng vật tư lấy từ route so sánh giá vì chi tiết báo giá không trả `items`.
  items: { id: string; suppliers: { id: string }[] }[];
};
type PurchaseOrder = { id: string; status: string };

describe('Purchase requests and the purchasing chain (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let adminUserId: string;
  let departmentId: string;
  let unitId: string;
  let supplierId: string;
  let steelId: string;
  let boltId: string;
  const codeSuffix = Date.now().toString(36).toUpperCase();
  let counter = 0;
  const nextName = (prefix: string) =>
    `${prefix}${codeSuffix}${String(++counter).padStart(2, '0')}`;

  // /stuck không có bộ lọc, sắp theo ngày cần tăng dần và tối đa 50 dòng, mà phiếu đã duyệt không
  // xoá được. Mỗi lần chạy lùi một ngày (mỗi 2 phút) trước 1990 để phiếu của lần chạy này luôn
  // đứng đầu danh sách, bỏ qua rác của các lần trước.
  const runsSinceAnchor = Math.floor(
    (Date.now() - Date.UTC(2026, 10, 30)) / (2 * 60 * 1000),
  );
  const neededDate = new Date(Date.UTC(1990, 0, 1) - runsSinceAnchor * 86400000)
    .toISOString()
    .slice(0, 10);

  const admin = (method: Method, path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${adminToken}`);
  const errorCodeOf = (response: { body: unknown }) =>
    (response.body as ErrorBody).errorCode;

  const createItem = async () => {
    const code = nextName('PRQ');
    await admin('post', '/api/items')
      .send({ code, name: `Vật tư chuỗi mua ${code}`, unitId, type: 'DIRECT' })
      .expect(204);
    const found = await admin('get', `/api/items?q=${code}`).expect(200);
    return (found.body as Page<{ id: string }>).data[0].id;
  };
  const detail = async (purchaseRequestId: string) =>
    (
      await admin('get', `/api/purchase-requests/${purchaseRequestId}`).expect(
        200,
      )
    ).body as PurchaseRequest;

  const createRequest = async () => {
    const note = nextName('Lý do chuỗi mua ');
    await admin('post', '/api/purchase-requests')
      .send({
        neededDate,
        departmentId,
        note,
        items: [
          { itemId: steelId, quantity: 10 },
          { itemId: boltId, quantity: 5 },
        ],
      })
      .expect(204);
    const found = await admin(
      'get',
      `/api/purchase-requests?requesterId=${adminUserId}&neededDate=${neededDate}&limit=100`,
    ).expect(200);
    const created = (found.body as Page<PurchaseRequest>).data.find(
      (candidate) => candidate.note === note,
    )!;
    return created.id;
  };

  const approvedRequest = async () => {
    const purchaseRequestId = await createRequest();
    await admin(
      'post',
      `/api/purchase-requests/${purchaseRequestId}/send`,
    ).expect(204);
    await admin(
      'post',
      `/api/purchase-requests/${purchaseRequestId}/approve`,
    ).expect(204);
    return purchaseRequestId;
  };

  const stuckRequest = async (purchaseRequestId: string) => {
    const stuck = await admin(
      'get',
      '/api/purchase-requests/stuck?limit=50',
    ).expect(200);
    return (stuck.body as StuckPurchaseRequest[]).find(
      (candidate) => candidate.id === purchaseRequestId,
    );
  };

  const setPurchasable = (
    purchaseRequestId: string,
    purchaseRequestItemId: string,
    requiresPurchase: boolean,
  ) =>
    admin(
      'patch',
      `/api/purchase-requests/${purchaseRequestId}/items/${purchaseRequestItemId}/purchasable`,
    ).send({ requiresPurchase });

  const quotationPayload = (lines: PurchaseRequestLine[]) => ({
    note: nextName('RFQ chuỗi mua '),
    items: lines.map((line) => ({
      itemId: line.item.id,
      allocations: [
        { purchaseRequestItemId: line.id, quantity: line.quantity },
      ],
      suppliers: [{ supplierId, unitPrice: 1000 }],
    })),
  });

  // Quotation tạo xong trả 204 nên tìm lại bằng mã phiếu đề xuất; chỉ lấy cái chưa thấy trước đó.
  const createQuotation = async (
    purchaseRequestId: string,
    lines: PurchaseRequestLine[],
  ) => {
    const { code } = await detail(purchaseRequestId);
    const before = await admin(
      'get',
      `/api/purchase-quotations?q=${code}&limit=50`,
    ).expect(200);
    const knownIds = (before.body as Page<{ id: string }>).data.map(
      (quotation) => quotation.id,
    );
    await admin('post', '/api/purchase-quotations')
      .send(quotationPayload(lines))
      .expect(204);
    const after = await admin(
      'get',
      `/api/purchase-quotations?q=${code}&limit=50`,
    ).expect(200);
    const created = (after.body as Page<{ id: string }>).data.find(
      (quotation) => !knownIds.includes(quotation.id),
    )!;
    const [quotation, comparison] = await Promise.all([
      admin('get', `/api/purchase-quotations/${created.id}`).expect(200),
      admin('get', `/api/purchase-quotations/${created.id}/comparison`).expect(
        200,
      ),
    ]);
    return {
      ...(quotation.body as Omit<Quotation, 'items'>),
      items: comparison.body as Quotation['items'],
    };
  };

  const approveQuotation = (quotation: Quotation) =>
    admin('post', `/api/purchase-quotations/${quotation.id}/approve`).send({
      selectedSuppliers: quotation.items.map((quotationItem) => ({
        quotationItemId: quotationItem.id,
        quotationItemSupplierId: quotationItem.suppliers[0].id,
      })),
    });

  const purchaseOrdersOf = async (purchaseRequestId: string) => {
    const found = await admin(
      'get',
      `/api/purchase-orders?purchaseRequestId=${purchaseRequestId}&limit=50`,
    ).expect(200);
    return (found.body as Page<PurchaseOrder>).data;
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
    const profile = await admin('get', '/api/users/me').expect(200);
    ({ userId: adminUserId, departmentId } = profile.body as {
      userId: string;
      departmentId: string;
    });
    const units = await admin('get', '/api/units').expect(200);
    unitId = (units.body as { id: string }[])[0].id;
    const suppliers = await admin('get', '/api/suppliers?limit=1').expect(200);
    supplierId = (suppliers.body as Page<{ id: string }>).data[0].id;

    steelId = await createItem();
    boltId = await createItem();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('stuck purchase requests', () => {
    it('lists only approved requests, with the lines not yet on a purchase order', async () => {
      const purchaseRequestId = await createRequest();
      const draftEntry = await stuckRequest(purchaseRequestId);
      await admin(
        'post',
        `/api/purchase-requests/${purchaseRequestId}/send`,
      ).expect(204);
      const pendingEntry = await stuckRequest(purchaseRequestId);
      await admin(
        'post',
        `/api/purchase-requests/${purchaseRequestId}/approve`,
      ).expect(204);

      const approvedEntry = await stuckRequest(purchaseRequestId);

      expect(draftEntry).toBeUndefined();
      expect(pendingEntry).toBeUndefined();
      expect(approvedEntry).toMatchObject({
        unorderedLineCount: 2,
        unorderedQuantity: 15,
        neededDate,
      });
      expect(approvedEntry!.daysOverdue).toBeGreaterThan(1000);
    });

    it('does not list a rejected request', async () => {
      const purchaseRequestId = await createRequest();
      await admin(
        'post',
        `/api/purchase-requests/${purchaseRequestId}/send`,
      ).expect(204);
      await admin('post', `/api/purchase-requests/${purchaseRequestId}/reject`)
        .send({ reason: 'Chưa duyệt' })
        .expect(204);

      expect(await stuckRequest(purchaseRequestId)).toBeUndefined();
    });

    it('drops a line marked as not purchased and the request once every line is', async () => {
      const purchaseRequestId = await approvedRequest();
      const { items } = await detail(purchaseRequestId);
      const [firstLine, secondLine] = items;

      await setPurchasable(purchaseRequestId, firstLine.id, false).expect(204);
      const afterOne = await stuckRequest(purchaseRequestId);
      await setPurchasable(purchaseRequestId, secondLine.id, false).expect(204);
      const afterBoth = await stuckRequest(purchaseRequestId);

      expect(afterOne).toMatchObject({
        unorderedLineCount: 1,
        unorderedQuantity: secondLine.quantity,
      });
      expect(afterBoth).toBeUndefined();
    });

    it('lists the earliest needed date first', async () => {
      await approvedRequest();

      const stuck = await admin(
        'get',
        '/api/purchase-requests/stuck?limit=50',
      ).expect(200);

      const neededDates = (stuck.body as StuckPurchaseRequest[]).map(
        (purchaseRequest) => purchaseRequest.neededDate,
      );
      expect(neededDates).toEqual([...neededDates].sort());
    });

    it('caps the result at the requested limit', async () => {
      await approvedRequest();
      await approvedRequest();

      const stuck = await admin(
        'get',
        '/api/purchase-requests/stuck?limit=1',
      ).expect(200);

      expect(stuck.body).toHaveLength(1);
    });

    it('rejects a limit outside 1-50 with 422', async () => {
      await admin('get', '/api/purchase-requests/stuck?limit=0').expect(422);
      await admin('get', '/api/purchase-requests/stuck?limit=51').expect(422);
      await admin('get', '/api/purchase-requests/stuck?limit=abc').expect(422);
    });
  });

  describe('marking a line as not purchased', () => {
    it.each(['DRAFT', 'PENDING_APPROVAL', 'REJECTED'] as const)(
      'is refused on a %s request with 409 E298',
      async (status) => {
        const purchaseRequestId = await createRequest();
        if (status !== 'DRAFT') {
          await admin(
            'post',
            `/api/purchase-requests/${purchaseRequestId}/send`,
          ).expect(204);
        }
        if (status === 'REJECTED') {
          await admin(
            'post',
            `/api/purchase-requests/${purchaseRequestId}/reject`,
          )
            .send({ reason: 'Chưa duyệt' })
            .expect(204);
        }
        const { items } = await detail(purchaseRequestId);

        const response = await setPurchasable(
          purchaseRequestId,
          items[0].id,
          false,
        ).expect(409);

        expect(errorCodeOf(response)).toBe(ErrorCode.E298);
        expect(
          (await detail(purchaseRequestId)).items[0].cancelledAt,
        ).toBeNull();
      },
    );

    it('stamps the line, keeps the first stamp on repeat and clears it when purchasable again', async () => {
      const purchaseRequestId = await approvedRequest();
      const { items } = await detail(purchaseRequestId);
      const lineId = items[0].id;

      await setPurchasable(purchaseRequestId, lineId, false).expect(204);
      const marked = (await detail(purchaseRequestId)).items.find(
        (line) => line.id === lineId,
      )!;
      await setPurchasable(purchaseRequestId, lineId, false).expect(204);
      const markedAgain = (await detail(purchaseRequestId)).items.find(
        (line) => line.id === lineId,
      )!;
      await setPurchasable(purchaseRequestId, lineId, true).expect(204);
      const restored = (await detail(purchaseRequestId)).items.find(
        (line) => line.id === lineId,
      )!;

      expect(marked.cancelledAt).not.toBeNull();
      expect(markedAgain.cancelledAt).toBe(marked.cancelledAt);
      expect(restored.cancelledAt).toBeNull();
    });

    it('answers 404 E113 for a line of another request and 422 for a bad body', async () => {
      const purchaseRequestId = await approvedRequest();
      const otherRequestId = await approvedRequest();
      const { items: otherItems } = await detail(otherRequestId);
      const { items } = await detail(purchaseRequestId);

      const foreign = await setPurchasable(
        purchaseRequestId,
        otherItems[0].id,
        false,
      ).expect(404);
      const unknown = await setPurchasable(
        purchaseRequestId,
        randomUUID(),
        false,
      ).expect(404);

      expect(errorCodeOf(foreign)).toBe(ErrorCode.E113);
      expect(errorCodeOf(unknown)).toBe(ErrorCode.E113);
      const path = `/api/purchase-requests/${purchaseRequestId}/items/${items[0].id}/purchasable`;
      await admin('patch', path).send({}).expect(422);
      await admin('patch', path).send({ requiresPurchase: 'no' }).expect(422);
    });
  });

  describe('quotation (RFQ) and purchase order (DMH) built from a request', () => {
    it('refuses to quote a line of a request that is not approved with 409 E125', async () => {
      const purchaseRequestId = await createRequest();
      const { items } = await detail(purchaseRequestId);

      const response = await admin('post', '/api/purchase-quotations')
        .send(quotationPayload(items))
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E125);
    });

    it('refuses to quote a line already marked as not purchased with 409 E125', async () => {
      const purchaseRequestId = await approvedRequest();
      const { items } = await detail(purchaseRequestId);
      await setPurchasable(purchaseRequestId, items[0].id, false).expect(204);

      const response = await admin('post', '/api/purchase-quotations')
        .send(quotationPayload([items[0]]))
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E125);
    });

    it('blocks marking a line while a draft or pending RFQ holds it (409 E299)', async () => {
      const purchaseRequestId = await approvedRequest();
      const { items } = await detail(purchaseRequestId);
      const quotation = await createQuotation(purchaseRequestId, items);

      const whileDraft = await setPurchasable(
        purchaseRequestId,
        items[0].id,
        false,
      ).expect(409);
      await admin(
        'post',
        `/api/purchase-quotations/${quotation.id}/send`,
      ).expect(204);
      const whilePending = await setPurchasable(
        purchaseRequestId,
        items[1].id,
        false,
      ).expect(409);

      expect(errorCodeOf(whileDraft)).toBe(ErrorCode.E299);
      expect(errorCodeOf(whilePending)).toBe(ErrorCode.E299);
      for (const line of (await detail(purchaseRequestId)).items) {
        expect(line.cancelledAt).toBeNull();
      }
    });

    it('frees the line again once the draft RFQ is deleted', async () => {
      const purchaseRequestId = await approvedRequest();
      const { items } = await detail(purchaseRequestId);
      const quotation = await createQuotation(purchaseRequestId, items);
      await setPurchasable(purchaseRequestId, items[0].id, false).expect(409);

      await admin('delete', `/api/purchase-quotations/${quotation.id}`).expect(
        204,
      );

      await setPurchasable(purchaseRequestId, items[0].id, false).expect(204);
    });

    it('turns the lines into a pending purchase order once the RFQ is approved', async () => {
      const purchaseRequestId = await approvedRequest();
      const { items } = await detail(purchaseRequestId);
      const quotation = await createQuotation(purchaseRequestId, items);
      await admin(
        'post',
        `/api/purchase-quotations/${quotation.id}/send`,
      ).expect(204);
      expect(await purchaseOrdersOf(purchaseRequestId)).toEqual([]);

      await approveQuotation(quotation).expect(204);

      const purchaseOrders = await purchaseOrdersOf(purchaseRequestId);
      expect(purchaseOrders).toHaveLength(1);
      expect(purchaseOrders[0].status).toBe('PENDING_CONFIRMATION');
      expect(await stuckRequest(purchaseRequestId)).toBeUndefined();
    });

    it('refuses to mark a line on an open purchase order with 409 E125', async () => {
      const purchaseRequestId = await approvedRequest();
      const { items } = await detail(purchaseRequestId);
      const quotation = await createQuotation(purchaseRequestId, items);
      await admin(
        'post',
        `/api/purchase-quotations/${quotation.id}/send`,
      ).expect(204);
      await approveQuotation(quotation).expect(204);

      const response = await setPurchasable(
        purchaseRequestId,
        items[0].id,
        false,
      ).expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E125);
      expect((await detail(purchaseRequestId)).items[0].cancelledAt).toBeNull();
    });

    it('shows the quotation and the purchase order in the related notes', async () => {
      const purchaseRequestId = await approvedRequest();
      const { items } = await detail(purchaseRequestId);
      const quotation = await createQuotation(purchaseRequestId, items);
      await admin(
        'post',
        `/api/purchase-quotations/${quotation.id}/send`,
      ).expect(204);
      await approveQuotation(quotation).expect(204);
      const [purchaseOrder] = await purchaseOrdersOf(purchaseRequestId);

      const response = await admin(
        'get',
        `/api/purchase-requests/${purchaseRequestId}/related-notes`,
      ).expect(200);

      const chain = response.body as {
        purchaseRequests: { id: string }[];
        quotations: { id: string; code: string }[];
        purchaseOrders: { id: string }[];
      };
      expect(chain.purchaseRequests.map((entry) => entry.id)).toEqual([
        purchaseRequestId,
      ]);
      expect(chain.quotations.map((entry) => entry.id)).toEqual([quotation.id]);
      expect(chain.purchaseOrders.map((entry) => entry.id)).toEqual([
        purchaseOrder.id,
      ]);
    });

    it('puts the lines back in the stuck list when the approved RFQ is cancelled', async () => {
      const purchaseRequestId = await approvedRequest();
      const { items } = await detail(purchaseRequestId);
      const quotation = await createQuotation(purchaseRequestId, items);
      await admin(
        'post',
        `/api/purchase-quotations/${quotation.id}/send`,
      ).expect(204);
      await approveQuotation(quotation).expect(204);

      await admin('post', `/api/purchase-quotations/${quotation.id}/cancel`)
        .send({ reason: 'Đổi nhà cung cấp' })
        .expect(204);

      expect(await purchaseOrdersOf(purchaseRequestId)).toEqual([]);
      expect(await stuckRequest(purchaseRequestId)).toMatchObject({
        unorderedLineCount: 2,
        unorderedQuantity: 15,
      });
      await setPurchasable(purchaseRequestId, items[0].id, false).expect(204);
    });

    it('puts the lines back in the stuck list when the only purchase order is cancelled', async () => {
      const purchaseRequestId = await approvedRequest();
      const { items } = await detail(purchaseRequestId);
      const quotation = await createQuotation(purchaseRequestId, items);
      await admin(
        'post',
        `/api/purchase-quotations/${quotation.id}/send`,
      ).expect(204);
      await approveQuotation(quotation).expect(204);
      const [purchaseOrder] = await purchaseOrdersOf(purchaseRequestId);

      await admin('post', `/api/purchase-orders/${purchaseOrder.id}/cancel`)
        .send({ reason: 'NCC hết hàng' })
        .expect(204);

      expect(await stuckRequest(purchaseRequestId)).toMatchObject({
        unorderedLineCount: 2,
      });
      await setPurchasable(purchaseRequestId, items[0].id, false).expect(204);
    });

    it('keeps an approved request locked while a quotation hangs off it', async () => {
      const purchaseRequestId = await approvedRequest();
      const { items } = await detail(purchaseRequestId);
      await createQuotation(purchaseRequestId, items);

      const responses = await Promise.all([
        admin('delete', `/api/purchase-requests/${purchaseRequestId}`),
        admin(
          'delete',
          `/api/purchase-requests/${purchaseRequestId}/items/${items[0].id}`,
        ),
        admin('post', `/api/purchase-requests/${purchaseRequestId}/send`),
      ]);

      for (const response of responses) {
        expect(response.status).toBe(409);
        expect(errorCodeOf(response)).toBe(ErrorCode.E114);
      }
    });
  });
});
