import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Workbook } from 'exceljs';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

type LedgerPage = {
  data: { purchaseRequest: { id: string } }[];
  pagination: { totalRecords: number };
};

type PurchaseRequestDetail = { requesterBy: { id: string } | null };

describe('Purchase ledger requester filter (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;
  let requesterId: string;
  const requesterIdByPurchaseRequestId = new Map<string, string | undefined>();

  const getLedger = async (query: Record<string, string>) => {
    const response = await request(app.getHttpServer())
      .get('/api/purchase-ledger')
      .query({ limit: 50, ...query })
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    return response.body as LedgerPage;
  };

  // Excel có dòng tiêu đề nên so sánh chênh lệch số dòng giữa hai lần xuất, không so số tuyệt đối.
  const countExportedRows = async (query: Record<string, string>) => {
    const response = await request(app.getHttpServer())
      .get('/api/purchase-ledger/export')
      .query(query)
      .set('Authorization', `Bearer ${accessToken}`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const workbook = new Workbook();
    await workbook.xlsx.load(response.body as ArrayBuffer);
    return workbook.worksheets[0].rowCount;
  };

  // Đọc theo id thay vì lấy 50 đề xuất đầu danh sách: dữ liệu mới của file khác đẩy chúng ra ngoài.
  const readRequesterId = async (purchaseRequestId: string) => {
    if (!requesterIdByPurchaseRequestId.has(purchaseRequestId)) {
      const response = await request(app.getHttpServer())
        .get(`/api/purchase-requests/${purchaseRequestId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      requesterIdByPurchaseRequestId.set(
        purchaseRequestId,
        (response.body as PurchaseRequestDetail).requesterBy?.id,
      );
    }
    return requesterIdByPurchaseRequestId.get(purchaseRequestId);
  };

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

    const allLines = await getLedger({});
    requesterId = (await readRequesterId(allLines.data[0].purchaseRequest.id))!;
    expect(requesterId).toBeDefined();
  });

  afterAll(async () => {
    await app.close();
  });

  it('keeps only the lines of purchase requests made by the requester', async () => {
    const requesterLines = await getLedger({ requesterId });

    expect(requesterLines.pagination.totalRecords).toBeGreaterThan(0);
    const purchaseRequestIds = [
      ...new Set(requesterLines.data.map((line) => line.purchaseRequest.id)),
    ];
    const requesterIds: (string | undefined)[] = [];
    for (const purchaseRequestId of purchaseRequestIds) {
      requesterIds.push(await readRequesterId(purchaseRequestId));
    }
    expect(requesterIds.every((id) => id === requesterId)).toBe(true);
  }, 30_000);

  it('exports as many fewer rows as the list shows for the requester', async () => {
    const allLines = await getLedger({});
    const requesterLines = await getLedger({ requesterId });

    const allRows = await countExportedRows({});
    const requesterRows = await countExportedRows({ requesterId });

    expect(allRows - requesterRows).toBe(
      allLines.pagination.totalRecords - requesterLines.pagination.totalRecords,
    );
  });

  it('exports as many fewer rows as the list shows for lines still waiting for a quotation', async () => {
    const allLines = await getLedger({});
    const remainingLines = await getLedger({ hasRemainingQuotation: 'true' });

    const allRows = await countExportedRows({});
    const remainingRows = await countExportedRows({
      hasRemainingQuotation: 'true',
    });

    expect(allRows - remainingRows).toBe(
      allLines.pagination.totalRecords - remainingLines.pagination.totalRecords,
    );
  });
});
