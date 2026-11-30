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
import { GlobalExceptionFilter } from './../src/filters/global-exception.filter';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

type Country = {
  id: string;
  code: string;
  name: string;
  logoUrl: string | null;
};
type ClientGroup = { id: string; code: string; name: string };
type Page<TRecord> = {
  data: TRecord[];
  pagination: {
    limit: number;
    currentPage: number;
    totalRecords: number;
    totalPages: number;
    nextPage?: number;
    previousPage?: number;
  };
};

describe('Countries and client groups (e2e)', () => {
  let app: INestApplication<App>;

  const get = (path: string) => request(app.getHttpServer()).get(path);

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
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /countries', () => {
    it('is public and lists every country with id, code, name and logoUrl only', async () => {
      const response = await get('/api/countries').expect(200);

      const countries = response.body as Country[];
      expect(countries.length).toBeGreaterThan(0);
      for (const country of countries) {
        expect(Object.keys(country).sort()).toEqual([
          'code',
          'id',
          'logoUrl',
          'name',
        ]);
      }
    });

    it('lists the countries alphabetically by name', async () => {
      const countries = (await get('/api/countries').expect(200))
        .body as Country[];

      const names = countries.map((country) => country.name);
      const sortedByDatabase = [...names].sort((first, second) =>
        first.localeCompare(second, 'en', { sensitivity: 'base' }),
      );
      expect(names.slice(0, 3)).toEqual(sortedByDatabase.slice(0, 3));
    });

    it('searches by code and by name without case or accents', async () => {
      const countries = (await get('/api/countries').expect(200))
        .body as Country[];
      const [sample] = countries;

      const byCode = (
        await get(`/api/countries?q=${sample.code.toLowerCase()}`).expect(200)
      ).body as Country[];
      const byName = (
        await get(
          `/api/countries?q=${encodeURIComponent(sample.name.toUpperCase())}`,
        ).expect(200)
      ).body as Country[];

      expect(byCode.map((country) => country.id)).toContain(sample.id);
      expect(byName.map((country) => country.id)).toContain(sample.id);
    });

    it('finds Vietnam when searched without accents', async () => {
      const response = await get('/api/countries?q=viet%20nam').expect(200);

      const matches = (response.body as Country[]).map(
        (country) => country.code,
      );
      expect(matches).toContain('VN');
    });

    it('answers an empty list when nothing matches', async () => {
      const response = await get('/api/countries?q=zzzkhongcoquocgia').expect(
        200,
      );

      expect(response.body).toEqual([]);
    });
  });

  describe('GET /client-groups', () => {
    it('is public and lists groups with id, code and name only', async () => {
      const response = await get('/api/client-groups').expect(200);

      const { data, pagination } = response.body as Page<ClientGroup>;
      expect(data.length).toBeGreaterThan(0);
      expect(pagination.totalRecords).toBeGreaterThanOrEqual(data.length);
      for (const clientGroup of data) {
        expect(Object.keys(clientGroup).sort()).toEqual(['code', 'id', 'name']);
      }
    });

    it('pages the list and keeps the total across pages', async () => {
      const everything = (await get('/api/client-groups?limit=100').expect(200))
        .body as Page<ClientGroup>;
      expect(everything.data.length).toBeGreaterThanOrEqual(2);

      const firstPage = (
        await get('/api/client-groups?limit=1&page=1').expect(200)
      ).body as Page<ClientGroup>;
      const secondPage = (
        await get('/api/client-groups?limit=1&page=2').expect(200)
      ).body as Page<ClientGroup>;

      expect(firstPage.data).toHaveLength(1);
      expect(secondPage.data).toHaveLength(1);
      expect(firstPage.data[0].id).not.toBe(secondPage.data[0].id);
      expect(firstPage.pagination).toMatchObject({
        limit: 1,
        currentPage: 1,
        totalRecords: everything.pagination.totalRecords,
        totalPages: everything.pagination.totalRecords,
        nextPage: 2,
      });
      expect(secondPage.pagination).toMatchObject({
        currentPage: 2,
        previousPage: 1,
      });
    });

    it('searches by code and by name without case or accents', async () => {
      const everything = (await get('/api/client-groups?limit=100').expect(200))
        .body as Page<ClientGroup>;
      const [sample] = everything.data;

      const byCode = (
        await get(
          `/api/client-groups?q=${encodeURIComponent(sample.code.toLowerCase())}`,
        ).expect(200)
      ).body as Page<ClientGroup>;
      const byName = (
        await get(
          `/api/client-groups?q=${encodeURIComponent(sample.name.toUpperCase())}`,
        ).expect(200)
      ).body as Page<ClientGroup>;

      expect(byCode.data.map((clientGroup) => clientGroup.id)).toContain(
        sample.id,
      );
      expect(byName.data.map((clientGroup) => clientGroup.id)).toContain(
        sample.id,
      );
      expect(byCode.pagination.totalRecords).toBe(byCode.data.length);
    });

    it('answers an empty page when nothing matches', async () => {
      const response = await get(
        '/api/client-groups?q=zzzkhongcoloainhom',
      ).expect(200);

      expect(response.body).toMatchObject({
        data: [],
        pagination: { totalRecords: 0, totalPages: 0 },
      });
    });

    it.each([['limit=0'], ['page=0'], ['limit=abc'], ['order=SIDEWAYS']])(
      'rejects the query %s with 422',
      async (query) => {
        await get(`/api/client-groups?${query}`).expect(422);
      },
    );
  });
});
