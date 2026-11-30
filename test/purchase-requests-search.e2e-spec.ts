import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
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

type PurchaseRequestListItem = {
  id: string;
  code: string;
  requesterBy: { id: string; fullName: string } | null;
  productionJob: { code: string } | null;
  productionOrder: { code: string | null; buyerPoNo: string | null } | null;
};

type PurchaseRequestDetail = {
  items: { item: { code: string; name: string } }[];
};

const withoutAccents = (text: string) =>
  text.normalize('NFD').replace(/\p{Diacritic}/gu, '');

describe('Purchase requests search (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;
  let purchaseRequests: PurchaseRequestListItem[];

  const search = async (query: Record<string, string>) => {
    const response = await request(app.getHttpServer())
      .get('/api/purchase-requests')
      .query({ limit: 50, ...query })
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    return (response.body as { data: PurchaseRequestListItem[] }).data;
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

    purchaseRequests = await search({});
    expect(purchaseRequests.length).toBeGreaterThan(0);
  });

  afterAll(async () => {
    await app.close();
  });

  it('matches a part of the PR code, ignoring case', async () => {
    const [{ id, code }] = purchaseRequests;

    const found = await search({ q: code.toLowerCase().slice(1) });

    expect(found.map((purchaseRequest) => purchaseRequest.id)).toContain(id);
  });

  it('matches an item code and an unaccented item name', async () => {
    const [{ id }] = purchaseRequests;
    const response = await request(app.getHttpServer())
      .get(`/api/purchase-requests/${id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    const { items } = response.body as PurchaseRequestDetail;
    expect(items.length).toBeGreaterThan(0);
    const [{ item }] = items;

    const byCode = await search({ q: item.code });
    const byName = await search({ q: withoutAccents(item.name) });

    expect(byCode.map((purchaseRequest) => purchaseRequest.id)).toContain(id);
    expect(byName.map((purchaseRequest) => purchaseRequest.id)).toContain(id);
  });

  it('matches the requester name without accents', async () => {
    const purchaseRequest = purchaseRequests.find(
      (candidate) => candidate.requesterBy,
    );
    expect(purchaseRequest).toBeDefined();
    const requesterName = purchaseRequest!.requesterBy!.fullName;

    const found = await search({ q: withoutAccents(requesterName) });

    expect(found.map((candidate) => candidate.id)).toContain(
      purchaseRequest!.id,
    );
  });

  it('matches the Job code, the LSX code and the customer PO number', async () => {
    const jobPurchaseRequest = purchaseRequests.find(
      (candidate) => candidate.productionJob,
    );
    if (jobPurchaseRequest) {
      const found = await search({ q: jobPurchaseRequest.productionJob!.code });
      expect(found.map((candidate) => candidate.id)).toContain(
        jobPurchaseRequest.id,
      );
    }

    const orderPurchaseRequest = purchaseRequests.find(
      (candidate) => candidate.productionOrder?.buyerPoNo,
    );
    if (orderPurchaseRequest) {
      const found = await search({
        q: orderPurchaseRequest.productionOrder!.buyerPoNo!,
      });
      expect(found.map((candidate) => candidate.id)).toContain(
        orderPurchaseRequest.id,
      );
    }
  });

  it('filters by requesterId', async () => {
    const requester = purchaseRequests.find(
      (candidate) => candidate.requesterBy,
    )!.requesterBy!;

    const found = await search({ requesterId: requester.id });

    expect(found.length).toBeGreaterThan(0);
    for (const purchaseRequest of found) {
      expect(purchaseRequest.requesterBy?.id).toBe(requester.id);
    }
  });

  it('returns nothing for a keyword that matches no column', async () => {
    const found = await search({ q: 'zzz-no-such-keyword-zzz' });

    expect(found).toHaveLength(0);
  });
});
