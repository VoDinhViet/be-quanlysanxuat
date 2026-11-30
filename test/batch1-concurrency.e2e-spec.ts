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

type IdOnly = { id: string };
type ErrorBody = { errorCode: string };
type ClientContact = { name: string; isPrimary: boolean };

describe('Batch 1: transactions and status races (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;
  const demoSuffix = Date.now().toString(36).toUpperCase();

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    // Cùng pipe và filter với `main.ts`: không có thì `?type=FG` không thành mảng và lỗi không
    // có dạng `ErrorDto` như app thật.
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
    accessToken = (login.body as { accessToken: string }).accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('clients: contacts are written in the same transaction as the client', () => {
    let clientGroupId: string;
    const clientCode = () => `DEMO-TX-${demoSuffix}`;

    beforeAll(async () => {
      const clientGroupsResponse = await request(app.getHttpServer())
        .get('/api/client-groups')
        .query({ limit: 1 })
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      const [clientGroup] = (clientGroupsResponse.body as { data: IdOnly[] })
        .data;
      clientGroupId = clientGroup.id;
    });

    it('creates, replaces contacts, rejects a duplicate code and deletes', async () => {
      await request(app.getHttpServer())
        .post('/api/clients')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          code: clientCode(),
          name: `DEMO transaction ${demoSuffix}`,
          clientGroupId,
          contacts: [
            { name: 'Contact A', isPrimary: true },
            { name: 'Contact B' },
          ],
        })
        .expect(204);

      const clientsResponse = await request(app.getHttpServer())
        .get('/api/clients')
        .query({ q: clientCode() })
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      const [createdClient] = (clientsResponse.body as { data: IdOnly[] }).data;
      const contactsUrl = `/api/clients/${createdClient.id}/contacts`;

      const contactsAfterCreate = await request(app.getHttpServer())
        .get(contactsUrl)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(
        (contactsAfterCreate.body as ClientContact[]).map(
          (contact) => contact.name,
        ),
      ).toEqual(expect.arrayContaining(['Contact A', 'Contact B']));

      await request(app.getHttpServer())
        .patch(`/api/clients/${createdClient.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          name: `DEMO transaction ${demoSuffix} edited`,
          contacts: [{ name: 'Contact C' }],
        })
        .expect(204);

      const contactsAfterUpdate = await request(app.getHttpServer())
        .get(contactsUrl)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(
        (contactsAfterUpdate.body as ClientContact[]).map(
          (contact) => contact.name,
        ),
      ).toEqual(['Contact C']);

      const duplicateResponse = await request(app.getHttpServer())
        .post('/api/clients')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          code: clientCode(),
          name: 'DEMO duplicate code',
          clientGroupId,
          contacts: [{ name: 'Should not be saved' }],
        })
        .expect(409);
      expect((duplicateResponse.body as ErrorBody).errorCode).toBe(
        ErrorCode.E024,
      );

      await request(app.getHttpServer())
        .delete(`/api/clients/${createdClient.id}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);
    });
  });

  describe('purchase requests: only one concurrent status change wins', () => {
    let purchaseRequestId: string;

    beforeAll(async () => {
      const itemsResponse = await request(app.getHttpServer())
        .get('/api/items')
        .query({ type: 'DIRECT', limit: 1 })
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      const [directItem] = (itemsResponse.body as { data: IdOnly[] }).data;

      const departmentsResponse = await request(app.getHttpServer())
        .get('/api/departments')
        .query({ limit: 1 })
        .expect(200);
      const [department] = (departmentsResponse.body as { data: IdOnly[] })
        .data;

      const demoNote = `DEMO-RACE ${demoSuffix}`;
      await request(app.getHttpServer())
        .post('/api/purchase-requests')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          neededDate: new Date().toISOString(),
          departmentId: department.id,
          note: demoNote,
          items: [{ itemId: directItem.id, quantity: 1 }],
        })
        .expect(204);

      const purchaseRequestsResponse = await request(app.getHttpServer())
        .get('/api/purchase-requests')
        .query({ limit: 20, order: 'DESC' })
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      const createdPurchaseRequest = (
        purchaseRequestsResponse.body as { data: (IdOnly & { note: string })[] }
      ).data.find((purchaseRequest) => purchaseRequest.note === demoNote);
      expect(createdPurchaseRequest).toBeDefined();
      purchaseRequestId = createdPurchaseRequest!.id;
    });

    it('lets one of two concurrent sends win and answers E114 to the other', async () => {
      const [firstSend, secondSend] = await Promise.all([
        request(app.getHttpServer())
          .post(`/api/purchase-requests/${purchaseRequestId}/send`)
          .set('Authorization', `Bearer ${accessToken}`),
        request(app.getHttpServer())
          .post(`/api/purchase-requests/${purchaseRequestId}/send`)
          .set('Authorization', `Bearer ${accessToken}`),
      ]);

      expect([firstSend.status, secondSend.status].sort()).toEqual([204, 409]);
      const losingSend = firstSend.status === 409 ? firstSend : secondSend;
      expect((losingSend.body as ErrorBody).errorCode).toBe(ErrorCode.E114);
    });

    it('lets one of two concurrent rejects win and answers E116 to the other', async () => {
      const [firstReject, secondReject] = await Promise.all([
        request(app.getHttpServer())
          .post(`/api/purchase-requests/${purchaseRequestId}/reject`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ reason: 'DEMO race' }),
        request(app.getHttpServer())
          .post(`/api/purchase-requests/${purchaseRequestId}/reject`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ reason: 'DEMO race' }),
      ]);

      expect([firstReject.status, secondReject.status].sort()).toEqual([
        204, 409,
      ]);
      const losingReject =
        firstReject.status === 409 ? firstReject : secondReject;
      expect((losingReject.body as ErrorBody).errorCode).toBe(ErrorCode.E116);
    });

    it('deletes the rejected demo purchase request', async () => {
      await request(app.getHttpServer())
        .delete(`/api/purchase-requests/${purchaseRequestId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);
    });
  });

  describe('orders: only one concurrent approve or reject wins', () => {
    let finishedGoodsItemId: string;

    const createPendingOrder = async (buyerPoNo: string) => {
      const orderResponse = await request(app.getHttpServer())
        .post('/api/orders')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          orderDate: new Date().toISOString(),
          dueDate: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
          buyerPoNo,
          status: 'PENDING_CONFIRMATION',
          items: [{ itemId: finishedGoodsItemId, quantity: 1 }],
        })
        .expect(201);
      return (orderResponse.body as IdOnly).id;
    };

    beforeAll(async () => {
      const itemsResponse = await request(app.getHttpServer())
        .get('/api/items')
        .query({ type: 'FG', limit: 1 })
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      const [finishedGoodsItem] = (itemsResponse.body as { data: IdOnly[] })
        .data;
      finishedGoodsItemId = finishedGoodsItem.id;
    });

    it('lets one of two concurrent rejects win, then deletes the demo order', async () => {
      const orderId = await createPendingOrder(
        `DEMO-RACE-REJECT-${demoSuffix}`,
      );

      const [firstReject, secondReject] = await Promise.all([
        request(app.getHttpServer())
          .post(`/api/orders/${orderId}/reject`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ reason: 'DEMO race' }),
        request(app.getHttpServer())
          .post(`/api/orders/${orderId}/reject`)
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ reason: 'DEMO race' }),
      ]);

      expect([firstReject.status, secondReject.status].sort()).toEqual([
        204, 409,
      ]);
      const losingReject =
        firstReject.status === 409 ? firstReject : secondReject;
      expect((losingReject.body as ErrorBody).errorCode).toBe(ErrorCode.E074);

      await request(app.getHttpServer())
        .delete(`/api/orders/${orderId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);
    });

    // Duyệt đơn sinh LSX và không có API xoá LSX nên đơn này ở lại DB local, nhận ra qua buyerPoNo.
    it('lets one of two concurrent approves win and seeds the plan once', async () => {
      const orderId = await createPendingOrder(
        `DEMO-RACE-APPROVE-${demoSuffix}`,
      );

      const [firstApprove, secondApprove] = await Promise.all([
        request(app.getHttpServer())
          .post(`/api/orders/${orderId}/approve`)
          .set('Authorization', `Bearer ${accessToken}`),
        request(app.getHttpServer())
          .post(`/api/orders/${orderId}/approve`)
          .set('Authorization', `Bearer ${accessToken}`),
      ]);

      expect([firstApprove.status, secondApprove.status].sort()).toEqual([
        204, 409,
      ]);
      const losingApprove =
        firstApprove.status === 409 ? firstApprove : secondApprove;
      expect((losingApprove.body as ErrorBody).errorCode).toBe(ErrorCode.E074);

      const orderResponse = await request(app.getHttpServer())
        .get(`/api/orders/${orderId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect((orderResponse.body as { status: string }).status).toBe(
        'AWAITING_PRODUCTION',
      );
    });
  });
});
