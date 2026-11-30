import {
  HttpStatus,
  INestApplication,
  UnprocessableEntityException,
  ValidationPipe,
  ClassSerializerInterceptor,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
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
  note: string | null;
  fromStock: number;
  cancelledAt: string | null;
  requiresPurchase: boolean;
  item: { id: string; code: string };
};
type PurchaseRequest = {
  id: string;
  code: string;
  status: string;
  note: string | null;
  neededDate: string;
  department: { id: string };
  requesterBy: { id: string } | null;
  senderBy: { id: string } | null;
  sentAt: string | null;
  approverBy: { id: string } | null;
  approvedAt: string | null;
  rejecterBy: { id: string } | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  productionOrder: unknown;
  productionJob: unknown;
  items: PurchaseRequestLine[];
};
type LineInput = { itemId: string; quantity: number; note?: string };

describe('Purchase requests state flow (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let adminUserId: string;
  let departmentId: string;
  let unitId: string;
  let clientId: string;
  let steelId: string;
  let boltId: string;
  let paintId: string;
  let finishedGoodId: string;
  const codeSuffix = Date.now().toString(36).toUpperCase();
  let counter = 0;
  const nextName = (prefix: string) =>
    `${prefix}${codeSuffix}${String(++counter).padStart(2, '0')}`;

  // Mỗi lần chạy dùng một ngày cần riêng ở năm 2090 để tìm lại phiếu vừa tạo qua list.
  const dayIndex = parseInt(codeSuffix, 36) % 336;
  const neededDateOf = (offset = 0) => {
    const index = (dayIndex + offset) % 336;
    const month = String(Math.floor(index / 28) + 1).padStart(2, '0');
    const day = String((index % 28) + 1).padStart(2, '0');
    return `2090-${month}-${day}`;
  };

  const authorized = (token: string, method: Method, path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
  const admin = (method: Method, path: string) =>
    authorized(adminToken, method, path);
  const errorCodeOf = (response: { body: unknown }) =>
    (response.body as ErrorBody).errorCode;

  const createItem = async (type: 'DIRECT' | 'FG') => {
    const name = nextName(type === 'DIRECT' ? 'Vật tư PR ' : 'Thành phẩm PR ');
    const code = nextName('PRV');
    await admin('post', '/api/items')
      .send({
        name,
        unitId,
        type,
        ...(type === 'DIRECT' ? { code } : { clientId }),
      })
      .expect(204);
    const foundItems = await admin(
      'get',
      `/api/items?q=${encodeURI(name)}`,
    ).expect(200);
    return (foundItems.body as Page<{ id: string }>).data[0].id;
  };

  const createRequest = async (
    items: LineInput[],
    neededDate = neededDateOf(),
  ) => {
    const note = nextName('Lý do đề xuất ');
    await admin('post', '/api/purchase-requests')
      .send({ neededDate, departmentId, note, items })
      .expect(204);
    const found = await admin(
      'get',
      `/api/purchase-requests?requesterId=${adminUserId}&neededDate=${neededDate}&limit=100`,
    ).expect(200);
    const created = (found.body as Page<PurchaseRequest>).data.find(
      (candidate) => candidate.note === note,
    );
    return created!.id;
  };

  const detail = async (purchaseRequestId: string) =>
    (
      await admin('get', `/api/purchase-requests/${purchaseRequestId}`).expect(
        200,
      )
    ).body as PurchaseRequest;

  const act = (purchaseRequestId: string, action: 'send' | 'approve') =>
    admin('post', `/api/purchase-requests/${purchaseRequestId}/${action}`);
  const reject = (purchaseRequestId: string, reason = 'Thiếu quy cách') =>
    admin('post', `/api/purchase-requests/${purchaseRequestId}/reject`).send({
      reason,
    });

  const requestInStatus = async (
    status: 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED',
  ) => {
    const purchaseRequestId = await createRequest([
      { itemId: steelId, quantity: 10 },
      { itemId: boltId, quantity: 5 },
    ]);
    if (status === 'DRAFT') return purchaseRequestId;
    await act(purchaseRequestId, 'send').expect(204);
    if (status === 'PENDING_APPROVAL') return purchaseRequestId;
    if (status === 'APPROVED') {
      await act(purchaseRequestId, 'approve').expect(204);
    } else {
      await reject(purchaseRequestId).expect(204);
    }
    return purchaseRequestId;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    // Như main.ts: getter `requiresPurchase` của DTO chỉ ra body nhờ interceptor này.
    app.useGlobalInterceptors(
      new ClassSerializerInterceptor(app.get(Reflector)),
    );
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

    const clients = await admin('get', '/api/clients?limit=1').expect(200);
    clientId = (clients.body as Page<{ id: string }>).data[0].id;

    steelId = await createItem('DIRECT');
    boltId = await createItem('DIRECT');
    paintId = await createItem('DIRECT');
    finishedGoodId = await createItem('FG');
  });

  afterAll(async () => {
    await app.close();
  });

  describe('creating a request', () => {
    it('creates a draft with a PR- code, the caller as requester and no production link', async () => {
      const purchaseRequestId = await createRequest([
        { itemId: steelId, quantity: 12.5, note: 'Thép tấm 3mm' },
        { itemId: boltId, quantity: 200 },
      ]);

      const purchaseRequest = await detail(purchaseRequestId);

      expect(purchaseRequest).toMatchObject({
        status: 'DRAFT',
        department: { id: departmentId },
        requesterBy: { id: adminUserId },
        senderBy: null,
        sentAt: null,
        approverBy: null,
        approvedAt: null,
        rejecterBy: null,
        rejectionReason: null,
        productionOrder: null,
        productionJob: null,
      });
      expect(purchaseRequest.code).toMatch(/^PR-\d{5,}$/);
      expect(purchaseRequest.neededDate.slice(0, 10)).toBe(neededDateOf());
    });

    it('stores every line with its quantity, note and the purchase flag', async () => {
      const purchaseRequestId = await createRequest([
        { itemId: steelId, quantity: 12.5, note: 'Thép tấm 3mm' },
        { itemId: boltId, quantity: 200 },
      ]);

      const { items } = await detail(purchaseRequestId);

      expect(items).toHaveLength(2);
      const steelLine = items.find((line) => line.item.id === steelId);
      const boltLine = items.find((line) => line.item.id === boltId);
      expect(steelLine).toMatchObject({
        quantity: 12.5,
        note: 'Thép tấm 3mm',
        fromStock: 0,
        cancelledAt: null,
        requiresPurchase: true,
      });
      expect(boltLine).toMatchObject({ quantity: 200, note: null });
    });

    it('generates a different code for every request', async () => {
      const firstId = await createRequest([{ itemId: steelId, quantity: 1 }]);
      const secondId = await createRequest([{ itemId: steelId, quantity: 1 }]);

      const [first, second] = await Promise.all([
        detail(firstId),
        detail(secondId),
      ]);

      expect(first.code).not.toBe(second.code);
    });

    it('ignores a status sent in the body and still creates a draft', async () => {
      const note = nextName('Cố ý gửi status ');
      await admin('post', '/api/purchase-requests')
        .send({
          neededDate: neededDateOf(),
          departmentId,
          note,
          status: 'APPROVED',
          items: [{ itemId: steelId, quantity: 1 }],
        })
        .expect(204);

      const found = await admin(
        'get',
        `/api/purchase-requests?requesterId=${adminUserId}&neededDate=${neededDateOf()}&limit=100`,
      ).expect(200);

      const created = (found.body as Page<PurchaseRequest>).data.find(
        (candidate) => candidate.note === note,
      );
      expect(created?.status).toBe('DRAFT');
    });

    it('rejects an unknown department with 404 E014', async () => {
      const response = await admin('post', '/api/purchase-requests')
        .send({
          neededDate: neededDateOf(),
          departmentId: randomUUID(),
          note: 'Bộ phận lạ',
          items: [{ itemId: steelId, quantity: 1 }],
        })
        .expect(404);

      expect(errorCodeOf(response)).toBe(ErrorCode.E014);
    });

    it('rejects an empty line list with 400 E146', async () => {
      const response = await admin('post', '/api/purchase-requests')
        .send({
          neededDate: neededDateOf(),
          departmentId,
          note: 'Không dòng',
          items: [],
        })
        .expect(400);

      expect(errorCodeOf(response)).toBe(ErrorCode.E146);
    });

    it('rejects the same item twice with 409 E147', async () => {
      const response = await admin('post', '/api/purchase-requests')
        .send({
          neededDate: neededDateOf(),
          departmentId,
          note: 'Trùng vật tư',
          items: [
            { itemId: steelId, quantity: 1 },
            { itemId: steelId, quantity: 2 },
          ],
        })
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E147);
    });

    it('rejects an unknown item with 404 E007', async () => {
      const response = await admin('post', '/api/purchase-requests')
        .send({
          neededDate: neededDateOf(),
          departmentId,
          note: 'Vật tư lạ',
          items: [{ itemId: randomUUID(), quantity: 1 }],
        })
        .expect(404);

      expect(errorCodeOf(response)).toBe(ErrorCode.E007);
    });

    it('rejects a finished good line with 400 E148', async () => {
      const response = await admin('post', '/api/purchase-requests')
        .send({
          neededDate: neededDateOf(),
          departmentId,
          note: 'Có thành phẩm',
          items: [
            { itemId: steelId, quantity: 1 },
            { itemId: finishedGoodId, quantity: 1 },
          ],
        })
        .expect(400);

      expect(errorCodeOf(response)).toBe(ErrorCode.E148);
    });

    it.each([
      ['a missing note', () => ({ note: undefined })],
      ['a note over 1000 characters', () => ({ note: 'x'.repeat(1001) })],
      ['a missing needed date', () => ({ neededDate: undefined })],
      ['an invalid needed date', () => ({ neededDate: 'not-a-date' })],
      ['a missing department', () => ({ departmentId: undefined })],
      ['a department that is not a UUID', () => ({ departmentId: '123' })],
      ['a missing line list', () => ({ items: undefined })],
      [
        'a zero quantity',
        () => ({ items: [{ itemId: steelId, quantity: 0 }] }),
      ],
      [
        'a negative quantity',
        () => ({ items: [{ itemId: steelId, quantity: -3 }] }),
      ],
      [
        'a line note over 500 characters',
        () => ({
          items: [{ itemId: steelId, quantity: 1, note: 'x'.repeat(501) }],
        }),
      ],
      [
        'a line item that is not a UUID',
        () => ({ items: [{ itemId: 'abc', quantity: 1 }] }),
      ],
    ])('rejects %s with 422', async (_label, makeOverride) => {
      await admin('post', '/api/purchase-requests')
        .send({
          neededDate: neededDateOf(),
          departmentId,
          note: 'Ghi chú',
          items: [{ itemId: steelId, quantity: 1 }],
          ...makeOverride(),
        })
        .expect(422);
    });

    it('rejects a missing line quantity with 422', async () => {
      await admin('post', '/api/purchase-requests')
        .send({
          neededDate: neededDateOf(),
          departmentId,
          note: 'Ghi chú',
          items: [{ itemId: steelId }],
        })
        .expect(422);
    });
  });

  describe('status transitions', () => {
    it('walks a request from draft to approved and records who and when', async () => {
      const purchaseRequestId = await createRequest([
        { itemId: steelId, quantity: 4 },
      ]);

      await act(purchaseRequestId, 'send').expect(204);
      const sent = await detail(purchaseRequestId);
      await act(purchaseRequestId, 'approve').expect(204);
      const approved = await detail(purchaseRequestId);

      expect(sent).toMatchObject({
        status: 'PENDING_APPROVAL',
        senderBy: { id: adminUserId },
        approverBy: null,
      });
      expect(sent.sentAt).not.toBeNull();
      expect(approved).toMatchObject({
        status: 'APPROVED',
        approverBy: { id: adminUserId },
      });
      expect(approved.approvedAt).not.toBeNull();
    });

    it('rejects a pending request with a reason and lets it be sent again', async () => {
      const purchaseRequestId = await requestInStatus('PENDING_APPROVAL');

      await reject(purchaseRequestId, 'Thiếu quy cách').expect(204);
      const rejected = await detail(purchaseRequestId);
      await act(purchaseRequestId, 'send').expect(204);
      const resent = await detail(purchaseRequestId);

      expect(rejected).toMatchObject({
        status: 'REJECTED',
        rejecterBy: { id: adminUserId },
        rejectionReason: 'Thiếu quy cách',
      });
      expect(rejected.rejectedAt).not.toBeNull();
      expect(resent.status).toBe('PENDING_APPROVAL');
    });

    it('requires a reason to reject', async () => {
      const purchaseRequestId = await requestInStatus('PENDING_APPROVAL');

      await admin('post', `/api/purchase-requests/${purchaseRequestId}/reject`)
        .send({})
        .expect(422);
      await reject(purchaseRequestId, 'x'.repeat(1001)).expect(422);

      expect((await detail(purchaseRequestId)).status).toBe('PENDING_APPROVAL');
    });

    it.each(['PENDING_APPROVAL', 'APPROVED'] as const)(
      'refuses to send a %s request with 409 E114',
      async (status) => {
        const purchaseRequestId = await requestInStatus(status);

        const response = await act(purchaseRequestId, 'send').expect(409);

        expect(errorCodeOf(response)).toBe(ErrorCode.E114);
        expect((await detail(purchaseRequestId)).status).toBe(status);
      },
    );

    it.each(['DRAFT', 'REJECTED', 'APPROVED'] as const)(
      'refuses to approve a %s request with 409 E116',
      async (status) => {
        const purchaseRequestId = await requestInStatus(status);

        const response = await act(purchaseRequestId, 'approve').expect(409);

        expect(errorCodeOf(response)).toBe(ErrorCode.E116);
        expect((await detail(purchaseRequestId)).status).toBe(status);
      },
    );

    it.each(['DRAFT', 'REJECTED', 'APPROVED'] as const)(
      'refuses to reject a %s request with 409 E116',
      async (status) => {
        const purchaseRequestId = await requestInStatus(status);

        const response = await reject(purchaseRequestId).expect(409);

        expect(errorCodeOf(response)).toBe(ErrorCode.E116);
        expect((await detail(purchaseRequestId)).status).toBe(status);
      },
    );

    it('answers 404 E112 to every action on an unknown request', async () => {
      const unknownId = randomUUID();
      const path = `/api/purchase-requests/${unknownId}`;
      const responses = await Promise.all([
        admin('get', path),
        admin('delete', path),
        act(unknownId, 'send'),
        act(unknownId, 'approve'),
        reject(unknownId),
        admin('post', `${path}/items`).send({
          items: [{ itemId: steelId, quantity: 1 }],
        }),
        admin('patch', `${path}/note`).send({ note: 'x' }),
        admin('patch', `${path}/needed-date`).send({
          neededDate: neededDateOf(),
        }),
        admin('patch', `${path}/items/${randomUUID()}`).send({ quantity: 1 }),
        admin('delete', `${path}/items/${randomUUID()}`),
        admin('patch', `${path}/items/${randomUUID()}/purchasable`).send({
          requiresPurchase: false,
        }),
      ]);

      for (const response of responses) {
        expect(response.status).toBe(404);
        expect(errorCodeOf(response)).toBe(ErrorCode.E112);
      }
    });

    it('rejects a malformed id with 400', async () => {
      await admin('get', '/api/purchase-requests/not-a-uuid').expect(400);
      await admin('post', '/api/purchase-requests/not-a-uuid/send').expect(400);
      await admin('delete', '/api/purchase-requests/not-a-uuid').expect(400);
    });

    it('lets only one of two simultaneous approvals win', async () => {
      const purchaseRequestId = await requestInStatus('PENDING_APPROVAL');

      const responses = await Promise.all([
        act(purchaseRequestId, 'approve'),
        act(purchaseRequestId, 'approve'),
      ]);

      expect(responses.map((response) => response.status).sort()).toEqual([
        204, 409,
      ]);
      const loser = responses.find((response) => response.status === 409);
      expect(errorCodeOf(loser!)).toBe(ErrorCode.E116);
    });

    it('lets only one of two simultaneous sends win', async () => {
      const purchaseRequestId = await requestInStatus('DRAFT');

      const responses = await Promise.all([
        act(purchaseRequestId, 'send'),
        act(purchaseRequestId, 'send'),
      ]);

      expect(responses.map((response) => response.status).sort()).toEqual([
        204, 409,
      ]);
      const loser = responses.find((response) => response.status === 409);
      expect(errorCodeOf(loser!)).toBe(ErrorCode.E114);
    });
  });

  describe('editing and deleting by status', () => {
    it.each(['PENDING_APPROVAL', 'APPROVED'] as const)(
      'locks lines, needed date and deletion of a %s request with 409 E114',
      async (status) => {
        const purchaseRequestId = await requestInStatus(status);
        const { items } = await detail(purchaseRequestId);
        const path = `/api/purchase-requests/${purchaseRequestId}`;

        const responses = await Promise.all([
          admin('post', `${path}/items`).send({
            items: [{ itemId: paintId, quantity: 1 }],
          }),
          admin('patch', `${path}/items/${items[0].id}`).send({ quantity: 99 }),
          admin('delete', `${path}/items/${items[0].id}`),
          admin('patch', `${path}/needed-date`).send({
            neededDate: neededDateOf(5),
          }),
          admin('delete', path),
        ]);

        for (const response of responses) {
          expect(response.status).toBe(409);
          expect(errorCodeOf(response)).toBe(ErrorCode.E114);
        }
        const unchanged = await detail(purchaseRequestId);
        expect(unchanged.items).toHaveLength(2);
        expect(unchanged.neededDate.slice(0, 10)).toBe(neededDateOf());
      },
    );

    it.each(['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED'] as const)(
      'still lets the note of a %s request change, and clears it with null',
      async (status) => {
        const purchaseRequestId = await requestInStatus(status);
        const path = `/api/purchase-requests/${purchaseRequestId}/note`;

        await admin('patch', path).send({ note: 'Ghi chú mới' }).expect(204);
        const changed = await detail(purchaseRequestId);
        await admin('patch', path).send({ note: null }).expect(204);
        const cleared = await detail(purchaseRequestId);

        expect(changed.note).toBe('Ghi chú mới');
        expect(cleared.note).toBeNull();
        expect(cleared.status).toBe(status);
      },
    );

    it('rejects a note over 1000 characters or a missing note with 422', async () => {
      const purchaseRequestId = await requestInStatus('DRAFT');
      const path = `/api/purchase-requests/${purchaseRequestId}/note`;

      await admin('patch', path)
        .send({ note: 'x'.repeat(1001) })
        .expect(422);
      await admin('patch', path).send({}).expect(422);
    });

    it('changes the needed date of a draft', async () => {
      const purchaseRequestId = await requestInStatus('DRAFT');

      await admin(
        'patch',
        `/api/purchase-requests/${purchaseRequestId}/needed-date`,
      )
        .send({ neededDate: neededDateOf(3) })
        .expect(204);

      expect((await detail(purchaseRequestId)).neededDate.slice(0, 10)).toBe(
        neededDateOf(3),
      );
    });

    it('rejects a missing or invalid needed date with 422', async () => {
      const purchaseRequestId = await requestInStatus('DRAFT');
      const path = `/api/purchase-requests/${purchaseRequestId}/needed-date`;

      await admin('patch', path).send({}).expect(422);
      await admin('patch', path).send({ neededDate: 'tomorrow' }).expect(422);
    });

    it('deletes a draft', async () => {
      const purchaseRequestId = await requestInStatus('DRAFT');

      await admin(
        'delete',
        `/api/purchase-requests/${purchaseRequestId}`,
      ).expect(204);

      const response = await admin(
        'get',
        `/api/purchase-requests/${purchaseRequestId}`,
      ).expect(404);
      expect(errorCodeOf(response)).toBe(ErrorCode.E112);
    });

    it('deletes a rejected request', async () => {
      const purchaseRequestId = await requestInStatus('REJECTED');

      await admin(
        'delete',
        `/api/purchase-requests/${purchaseRequestId}`,
      ).expect(204);

      await admin('get', `/api/purchase-requests/${purchaseRequestId}`).expect(
        404,
      );
    });

    describe('a rejected request goes back to draft on any edit', () => {
      const expectBackToDraft = async (purchaseRequestId: string) => {
        const purchaseRequest = await detail(purchaseRequestId);
        expect(purchaseRequest.status).toBe('DRAFT');
        expect(purchaseRequest.rejectionReason).toBe('Thiếu quy cách');
      };

      it('when a line is added', async () => {
        const purchaseRequestId = await requestInStatus('REJECTED');

        await admin('post', `/api/purchase-requests/${purchaseRequestId}/items`)
          .send({ items: [{ itemId: paintId, quantity: 2 }] })
          .expect(204);

        await expectBackToDraft(purchaseRequestId);
      });

      it('when a line is changed', async () => {
        const purchaseRequestId = await requestInStatus('REJECTED');
        const { items } = await detail(purchaseRequestId);

        await admin(
          'patch',
          `/api/purchase-requests/${purchaseRequestId}/items/${items[0].id}`,
        )
          .send({ quantity: 3 })
          .expect(204);

        await expectBackToDraft(purchaseRequestId);
      });

      it('when a line is deleted', async () => {
        const purchaseRequestId = await requestInStatus('REJECTED');
        const { items } = await detail(purchaseRequestId);

        await admin(
          'delete',
          `/api/purchase-requests/${purchaseRequestId}/items/${items[0].id}`,
        ).expect(204);

        await expectBackToDraft(purchaseRequestId);
      });

      it('when the needed date is changed', async () => {
        const purchaseRequestId = await requestInStatus('REJECTED');

        await admin(
          'patch',
          `/api/purchase-requests/${purchaseRequestId}/needed-date`,
        )
          .send({ neededDate: neededDateOf(4) })
          .expect(204);

        await expectBackToDraft(purchaseRequestId);
      });

      it('but not when only the note is changed', async () => {
        const purchaseRequestId = await requestInStatus('REJECTED');

        await admin('patch', `/api/purchase-requests/${purchaseRequestId}/note`)
          .send({ note: 'Giải trình thêm' })
          .expect(204);

        expect((await detail(purchaseRequestId)).status).toBe('REJECTED');
      });
    });
  });

  describe('line rules', () => {
    it('adds new lines to a draft', async () => {
      const purchaseRequestId = await requestInStatus('DRAFT');

      await admin('post', `/api/purchase-requests/${purchaseRequestId}/items`)
        .send({ items: [{ itemId: paintId, quantity: 7, note: 'Sơn lót' }] })
        .expect(204);

      const { items } = await detail(purchaseRequestId);
      expect(items).toHaveLength(3);
      expect(items.find((line) => line.item.id === paintId)).toMatchObject({
        quantity: 7,
        note: 'Sơn lót',
      });
    });

    it('lists the lines ordered by item code, not by insertion order', async () => {
      // Vật tư tạo sau có mã lớn hơn: thêm nó vào phiếu trước để thứ tự chèn ngược thứ tự mã.
      const purchaseRequestId = await createRequest([
        { itemId: paintId, quantity: 1 },
        { itemId: steelId, quantity: 1 },
      ]);

      const { items } = await detail(purchaseRequestId);

      expect(items.map((line) => line.item.id)).toEqual([steelId, paintId]);
    });

    it('refuses an item already on the request with 409 E287', async () => {
      const purchaseRequestId = await requestInStatus('DRAFT');

      const response = await admin(
        'post',
        `/api/purchase-requests/${purchaseRequestId}/items`,
      )
        .send({
          items: [
            { itemId: paintId, quantity: 1 },
            { itemId: steelId, quantity: 1 },
          ],
        })
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E287);
      expect((await detail(purchaseRequestId)).items).toHaveLength(2);
    });

    it('refuses the same new item twice with 409 E147', async () => {
      const purchaseRequestId = await requestInStatus('DRAFT');

      const response = await admin(
        'post',
        `/api/purchase-requests/${purchaseRequestId}/items`,
      )
        .send({
          items: [
            { itemId: paintId, quantity: 1 },
            { itemId: paintId, quantity: 2 },
          ],
        })
        .expect(409);

      expect(errorCodeOf(response)).toBe(ErrorCode.E147);
    });

    it('refuses an empty list, an unknown item and a finished good', async () => {
      const purchaseRequestId = await requestInStatus('DRAFT');
      const path = `/api/purchase-requests/${purchaseRequestId}/items`;

      const empty = await admin('post', path).send({ items: [] }).expect(400);
      const unknown = await admin('post', path)
        .send({ items: [{ itemId: randomUUID(), quantity: 1 }] })
        .expect(404);
      const finishedGood = await admin('post', path)
        .send({ items: [{ itemId: finishedGoodId, quantity: 1 }] })
        .expect(400);

      expect(errorCodeOf(empty)).toBe(ErrorCode.E146);
      expect(errorCodeOf(unknown)).toBe(ErrorCode.E007);
      expect(errorCodeOf(finishedGood)).toBe(ErrorCode.E148);
    });

    it('rejects a bad add-lines body with 422', async () => {
      const purchaseRequestId = await requestInStatus('DRAFT');
      const path = `/api/purchase-requests/${purchaseRequestId}/items`;

      await admin('post', path).send({}).expect(422);
      await admin('post', path)
        .send({ items: [{ itemId: paintId, quantity: 0 }] })
        .expect(422);
    });

    it('changes the quantity and the note of a line', async () => {
      const purchaseRequestId = await requestInStatus('DRAFT');
      const { items } = await detail(purchaseRequestId);
      const [line] = items;

      await admin(
        'patch',
        `/api/purchase-requests/${purchaseRequestId}/items/${line.id}`,
      )
        .send({ quantity: 33.5, note: 'Đổi SL' })
        .expect(204);

      const changedLine = (await detail(purchaseRequestId)).items.find(
        (candidate) => candidate.id === line.id,
      );
      expect(changedLine).toMatchObject({ quantity: 33.5, note: 'Đổi SL' });
    });

    it('keeps a line as it was for an empty body', async () => {
      const purchaseRequestId = await requestInStatus('DRAFT');
      const { items } = await detail(purchaseRequestId);
      const [line] = items;

      await admin(
        'patch',
        `/api/purchase-requests/${purchaseRequestId}/items/${line.id}`,
      )
        .send({})
        .expect(204);

      const sameLine = (await detail(purchaseRequestId)).items.find(
        (candidate) => candidate.id === line.id,
      );
      expect(sameLine).toMatchObject({
        quantity: line.quantity,
        note: line.note,
      });
    });

    it('rejects a zero or negative quantity on update with 422', async () => {
      const purchaseRequestId = await requestInStatus('DRAFT');
      const { items } = await detail(purchaseRequestId);
      const path = `/api/purchase-requests/${purchaseRequestId}/items/${items[0].id}`;

      await admin('patch', path).send({ quantity: 0 }).expect(422);
      await admin('patch', path).send({ quantity: -1 }).expect(422);
      await admin('patch', path)
        .send({ note: 'x'.repeat(501) })
        .expect(422);
    });

    it('answers 404 E113 for a line that does not belong to the request', async () => {
      const purchaseRequestId = await requestInStatus('DRAFT');
      const otherRequestId = await requestInStatus('DRAFT');
      const { items: otherItems } = await detail(otherRequestId);
      const base = `/api/purchase-requests/${purchaseRequestId}/items`;

      const unknownLine = await admin('patch', `${base}/${randomUUID()}`)
        .send({ quantity: 1 })
        .expect(404);
      const foreignLine = await admin('patch', `${base}/${otherItems[0].id}`)
        .send({ quantity: 1 })
        .expect(404);
      const foreignDelete = await admin(
        'delete',
        `${base}/${otherItems[0].id}`,
      ).expect(404);

      expect(errorCodeOf(unknownLine)).toBe(ErrorCode.E113);
      expect(errorCodeOf(foreignLine)).toBe(ErrorCode.E113);
      expect(errorCodeOf(foreignDelete)).toBe(ErrorCode.E113);
      expect((await detail(otherRequestId)).items).toHaveLength(2);
    });

    it('deletes a line but never the last one (409 E115)', async () => {
      const purchaseRequestId = await requestInStatus('DRAFT');
      const { items } = await detail(purchaseRequestId);
      const base = `/api/purchase-requests/${purchaseRequestId}/items`;

      await admin('delete', `${base}/${items[0].id}`).expect(204);
      const response = await admin('delete', `${base}/${items[1].id}`).expect(
        409,
      );

      expect(errorCodeOf(response)).toBe(ErrorCode.E115);
      const { items: remaining } = await detail(purchaseRequestId);
      expect(remaining.map((line) => line.id)).toEqual([items[1].id]);
    });

    describe('a failed edit leaves a rejected request rejected', () => {
      const expectStillRejected = async (purchaseRequestId: string) => {
        const purchaseRequest = await detail(purchaseRequestId);
        expect(purchaseRequest.status).toBe('REJECTED');
        expect(purchaseRequest.rejectionReason).toBe('Thiếu quy cách');
      };

      it('when the line does not exist (E113)', async () => {
        const purchaseRequestId = await requestInStatus('REJECTED');

        const response = await admin(
          'patch',
          `/api/purchase-requests/${purchaseRequestId}/items/${randomUUID()}`,
        )
          .send({ quantity: 1 })
          .expect(404);

        expect(errorCodeOf(response)).toBe(ErrorCode.E113);
        await expectStillRejected(purchaseRequestId);
      });

      it('when the last line would be deleted (E115)', async () => {
        const purchaseRequestId = await createRequest([
          { itemId: steelId, quantity: 1 },
        ]);
        await act(purchaseRequestId, 'send').expect(204);
        await reject(purchaseRequestId).expect(204);
        const { items } = await detail(purchaseRequestId);

        const response = await admin(
          'delete',
          `/api/purchase-requests/${purchaseRequestId}/items/${items[0].id}`,
        ).expect(409);

        expect(errorCodeOf(response)).toBe(ErrorCode.E115);
        await expectStillRejected(purchaseRequestId);
      });

      it('when the item is already on the request (E287)', async () => {
        const purchaseRequestId = await requestInStatus('REJECTED');

        const response = await admin(
          'post',
          `/api/purchase-requests/${purchaseRequestId}/items`,
        )
          .send({ items: [{ itemId: steelId, quantity: 1 }] })
          .expect(409);

        expect(errorCodeOf(response)).toBe(ErrorCode.E287);
        await expectStillRejected(purchaseRequestId);
      });
    });

    it('refuses an item that was soft-deleted with 404 E007', async () => {
      const deletedItemId = await createItem('DIRECT');
      await admin('delete', `/api/items/${deletedItemId}`).expect(204);
      const purchaseRequestId = await requestInStatus('DRAFT');

      const onCreate = await admin('post', '/api/purchase-requests')
        .send({
          neededDate: neededDateOf(),
          departmentId,
          note: 'Vật tư đã xoá',
          items: [{ itemId: deletedItemId, quantity: 1 }],
        })
        .expect(404);
      const onAddLine = await admin(
        'post',
        `/api/purchase-requests/${purchaseRequestId}/items`,
      )
        .send({ items: [{ itemId: deletedItemId, quantity: 1 }] })
        .expect(404);

      expect(errorCodeOf(onCreate)).toBe(ErrorCode.E007);
      expect(errorCodeOf(onAddLine)).toBe(ErrorCode.E007);
    });
  });
});
