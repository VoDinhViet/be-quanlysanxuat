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

type JobPartOperation = { isReady: boolean };

describe('Ready part counts (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;

  const get = async <T>(path: string): Promise<T> => {
    const response = await request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    return response.body as T;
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
  });

  afterAll(async () => {
    await app.close();
  });

  it('shows the same total on the menu, the operation tiles and the Job parts', async () => {
    const { productionOperationsWaiting } = await get<{
      productionOperationsWaiting: number;
    }>('/api/reports/pending-approvals');

    const tiles = await get<{ waitingPartCount: number }[]>(
      '/api/production-execution/operations',
    );
    const tileTotal = tiles.reduce(
      (total, tile) => total + tile.waitingPartCount,
      0,
    );

    const jobs = await get<{ data: { id: string }[] }>(
      '/api/production-jobs?status=IN_PROGRESS&limit=100',
    );
    let jobPartTotal = 0;
    for (const job of jobs.data) {
      const parts = await get<{ operations: JobPartOperation[] }[]>(
        `/api/production-jobs/${job.id}/operations`,
      );
      jobPartTotal += parts
        .flatMap((part) => part.operations)
        .filter((operation) => operation.isReady).length;
    }

    expect(productionOperationsWaiting).toBeGreaterThan(0);
    expect(tileTotal).toBe(productionOperationsWaiting);
    expect(jobPartTotal).toBe(productionOperationsWaiting);
  });
});
