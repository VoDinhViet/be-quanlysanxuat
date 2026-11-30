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

type QuotationListItem = { id: string; code: string };

type QuotationLine = {
  item: { code: string; name: string };
  allocations: { purchaseRequest: { code: string } }[];
};

const withoutAccents = (text: string) =>
  text.normalize('NFD').replace(/\p{Diacritic}/gu, '');

describe('Purchase quotations search (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;
  let quotations: QuotationListItem[];
  let quotationLines: QuotationLine[];

  const search = async (query: Record<string, string>) => {
    const response = await request(app.getHttpServer())
      .get('/api/purchase-quotations')
      .query({ limit: 50, ...query })
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    return (response.body as { data: QuotationListItem[] }).data;
  };

  const searchIds = async (q: string) =>
    (await search({ q })).map((quotation) => quotation.id);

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

    quotations = await search({});
    expect(quotations.length).toBeGreaterThan(0);

    const comparison = await request(app.getHttpServer())
      .get(`/api/purchase-quotations/${quotations[0].id}/comparison`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    quotationLines = comparison.body as QuotationLine[];
    expect(quotationLines.length).toBeGreaterThan(0);
  });

  afterAll(async () => {
    await app.close();
  });

  it('matches a part of the quotation code, ignoring case', async () => {
    const [{ id, code }] = quotations;

    expect(await searchIds(code.toLowerCase().slice(1))).toContain(id);
  });

  it('matches an item code and an unaccented item name', async () => {
    const [{ id }] = quotations;
    const { item } = quotationLines[0];

    expect(await searchIds(item.code)).toContain(id);
    expect(await searchIds(withoutAccents(item.name))).toContain(id);
  });

  it('matches the code of the purchase request behind a line', async () => {
    const [{ id }] = quotations;
    const itemWithRequest = quotationLines.find(
      (quotationLine) => quotationLine.allocations.length > 0,
    );
    expect(itemWithRequest).toBeDefined();

    const purchaseRequestCode =
      itemWithRequest!.allocations[0].purchaseRequest.code;

    expect(await searchIds(purchaseRequestCode)).toContain(id);
  });

  it('returns nothing for a keyword that matches no column', async () => {
    expect(await search({ q: 'zzz-no-such-keyword-zzz' })).toHaveLength(0);
  });
});
