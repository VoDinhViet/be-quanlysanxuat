import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Workbook } from 'exceljs';
import request from 'supertest';
import { App } from 'supertest/types';
import { ErrorCode } from '../src/constants/error-code.constant';
import {
  PaymentRequestLogAction,
  PaymentRequestStatus,
} from '../src/database/schemas';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

type PaymentRequestDetail = {
  id: string;
  code: string;
  status: PaymentRequestStatus;
  requestedAmount: number;
  extraCost: number;
  purchaseOrder: { id: string };
};

type PaymentRequestLog = {
  action: PaymentRequestLogAction;
  performerBy: { id: string } | null;
};

describe('Payment request negative extra cost and recreate (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;
  let paymentRequestId: string;
  let purchaseOrderId: string;
  let originalRequestedAmount: number;

  const authorized = (method: 'get' | 'post' | 'patch', path: string) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${accessToken}`);

  const getPaymentRequest = async () => {
    const response = await authorized(
      'get',
      `/api/payment-requests/${paymentRequestId}`,
    ).expect(200);
    return response.body as PaymentRequestDetail;
  };

  const updateExtraCost = (extraCost: number) =>
    authorized(
      'patch',
      `/api/payment-requests/${paymentRequestId}/extra-cost`,
    ).send({ extraCost });

  const updateAdvancePayment = (advancePaymentAmount: number) =>
    authorized(
      'patch',
      `/api/purchase-orders/${purchaseOrderId}/advance-payment`,
    ).send({ advancePaymentAmount });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();

    const login = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ identifier: 'admin', password: '123456' })
      .expect(200);
    accessToken = (login.body as { accessToken: string }).accessToken;

    const paymentRequests = await authorized(
      'get',
      '/api/payment-requests?limit=50&status=DRAFT',
    ).expect(200);
    const draftPaymentRequest = (
      paymentRequests.body as { data: PaymentRequestDetail[] }
    ).data.find(
      (paymentRequest) => paymentRequest.status === PaymentRequestStatus.DRAFT,
    );
    expect(draftPaymentRequest).toBeDefined();
    paymentRequestId = draftPaymentRequest!.id;

    const paymentRequest = await getPaymentRequest();
    purchaseOrderId = paymentRequest.purchaseOrder.id;
    originalRequestedAmount = paymentRequest.requestedAmount;
    expect(paymentRequest.extraCost).toBe(0);
  });

  afterAll(async () => {
    await updateExtraCost(0);
    await updateAdvancePayment(0);
    await app.close();
  });

  it('lowers the requested amount by a negative extra cost', async () => {
    await updateExtraCost(-1000).expect(204);

    const paymentRequest = await getPaymentRequest();
    expect(paymentRequest.extraCost).toBe(-1000);
    expect(paymentRequest.requestedAmount).toBe(originalRequestedAmount - 1000);
  });

  it('exports the negative extra cost as a deduction', async () => {
    const response = await authorized('get', '/api/payment-requests/export')
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const workbook = new Workbook();
    await workbook.xlsx.load(response.body as ArrayBuffer);

    const numberFormats = new Set<string>();
    workbook.worksheets[0].eachRow((exportedRow) =>
      exportedRow.eachCell((cell) => {
        if (cell.numFmt) numberFormats.add(cell.numFmt);
      }),
    );
    expect(
      [...numberFormats].some((format) => format.includes('Giảm trừ')),
    ).toBe(true);
  });

  it('rejects an extra cost that would push the requested amount below zero', async () => {
    const response = await updateExtraCost(-originalRequestedAmount - 1).expect(
      422,
    );

    expect((response.body as { errorCode: string }).errorCode).toBe(
      ErrorCode.E328,
    );
    expect((await getPaymentRequest()).extraCost).toBe(-1000);
  });

  it('rejects an advance payment that would push the requested amount below zero', async () => {
    const response = await updateAdvancePayment(originalRequestedAmount).expect(
      422,
    );

    expect((response.body as { errorCode: string }).errorCode).toBe(
      ErrorCode.E328,
    );
  });

  it('refuses to recreate a request that is not cancelled', async () => {
    const response = await authorized(
      'post',
      `/api/payment-requests/${paymentRequestId}/recreate`,
    ).expect(409);

    expect((response.body as { errorCode: string }).errorCode).toBe(
      ErrorCode.E158,
    );
  });

  it('returns not found when recreating an unknown request', async () => {
    const response = await authorized(
      'post',
      '/api/payment-requests/00000000-0000-4000-8000-000000000000/recreate',
    ).expect(404);

    expect((response.body as { errorCode: string }).errorCode).toBe(
      ErrorCode.E157,
    );
  });

  it('recreates a cancelled request as a draft with the same code and no extra cost', async () => {
    const { code } = await getPaymentRequest();
    await authorized('post', `/api/payment-requests/${paymentRequestId}/cancel`)
      .send({ reason: 'Hủy để kiểm tra tạo lại phiếu' })
      .expect(204);
    expect((await getPaymentRequest()).status).toBe(
      PaymentRequestStatus.CANCELLED,
    );

    await authorized(
      'post',
      `/api/payment-requests/${paymentRequestId}/recreate`,
    ).expect(204);

    const recreated = await getPaymentRequest();
    expect(recreated.status).toBe(PaymentRequestStatus.DRAFT);
    expect(recreated.code).toBe(code);
    expect(recreated.extraCost).toBe(0);
    expect(recreated.requestedAmount).toBe(originalRequestedAmount);
  });

  it('logs who recreated the request', async () => {
    const response = await authorized(
      'get',
      `/api/payment-requests/${paymentRequestId}/logs?limit=50`,
    ).expect(200);
    const logs = (response.body as { data: PaymentRequestLog[] }).data;

    const createdLog = logs.find(
      (log) =>
        log.action === PaymentRequestLogAction.CREATED && log.performerBy,
    );
    expect(createdLog).toBeDefined();
  });
});
