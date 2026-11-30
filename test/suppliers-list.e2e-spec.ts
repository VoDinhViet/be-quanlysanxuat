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
import { GlobalExceptionFilter } from './../src/filters/global-exception.filter';
import { AppModule } from './../src/app.module';

// puppeteer chỉ có bản ESM nên jest không nạp được.
jest.mock('puppeteer', () => ({
  __esModule: true,
  default: {
    launch: () => Promise.resolve({ close: () => Promise.resolve() }),
  },
}));

interface SupplierListItem {
  id: string;
  code: string;
  name: string;
  status: string;
  group: { id: string; code: string; name: string } | null;
  country: { id: string } | null;
  payment: { bankName: string | null };
  representatives: { name: string; isPrimary: boolean }[];
}

interface SupplierPage {
  data: SupplierListItem[];
  pagination: { totalRecords: number };
}

interface SupplierGroupListItem {
  id: string;
  code: string;
  name: string;
}

const withoutAccents = (text: string) =>
  text.normalize('NFD').replace(/\p{Diacritic}/gu, '');

describe('Suppliers list, stats and groups (e2e)', () => {
  let app: INestApplication<App>;
  let accessToken: string;
  let supplierGroups: SupplierGroupListItem[];
  let countryIds: string[];
  const codeSuffix = Date.now().toString(36).toUpperCase();
  const codePrefix = `E2E-LST-${codeSuffix}`;
  const taxCodeOfAlpha = `TL${codeSuffix}`;
  // Tên đại diện duy nhất theo lần chạy, có dấu để thử tìm không phân biệt dấu.
  const representativeName = `Đặng Quốc Hưng ${codeSuffix}`;
  const supplierIds: Record<'alpha' | 'beta' | 'gamma', string> = {
    alpha: '',
    beta: '',
    gamma: '',
  };

  const authorized = (path: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${accessToken}`);

  const listSuppliers = async (query: Record<string, string | number>) => {
    const response = await authorized('/api/suppliers')
      .query({ q: codePrefix, ...query })
      .expect(200);
    return response.body as SupplierPage;
  };

  const listedCodes = async (query: Record<string, string | number>) =>
    (await listSuppliers(query)).data.map((supplier) => supplier.code);

  const createSupplier = async (
    letter: string,
    overrides: Record<string, unknown>,
  ) => {
    const response = await request(app.getHttpServer())
      .post('/api/suppliers')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        code: `${codePrefix}-${letter}`,
        name: `Công ty ${letter} ${codeSuffix}`,
        type: 'COMPANY',
        address: 'Địa chỉ thử',
        ...overrides,
      })
      .expect(201);
    return (response.body as { id: string }).id;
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
    accessToken = (login.body as { accessToken: string }).accessToken;

    const groupPage = await request(app.getHttpServer())
      .get('/api/supplier-groups?limit=50')
      .expect(200);
    supplierGroups = (groupPage.body as { data: SupplierGroupListItem[] }).data;
    expect(supplierGroups.length).toBeGreaterThanOrEqual(2);
    const countries = await authorized('/api/countries').expect(200);
    countryIds = (countries.body as { id: string }[]).map(({ id }) => id);

    // Ba nhà cung cấp tạo lần lượt để thứ tự createdAt giảm dần là gamma, beta, alpha.
    supplierIds.alpha = await createSupplier('ALPHA', {
      taxCode: taxCodeOfAlpha,
      supplierGroupId: supplierGroups[0].id,
      countryId: countryIds[0],
      status: 'ACTIVE',
      payment: { bankName: 'Ngân hàng thử' },
      representatives: [
        { name: 'Người liên hệ phụ' },
        { name: representativeName, isPrimary: true },
      ],
    });
    supplierIds.beta = await createSupplier('BETA', {
      supplierGroupId: supplierGroups[1].id,
      countryId: countryIds[1],
      status: 'PAUSED',
    });
    supplierIds.gamma = await createSupplier('GAMMA', {
      status: 'STOPPED',
    });
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /suppliers', () => {
    it('lists newest first with the group, country, payment and representatives', async () => {
      const page = await listSuppliers({});

      expect(page.pagination.totalRecords).toBe(3);
      expect(page.data.map((supplier) => supplier.id)).toEqual([
        supplierIds.gamma,
        supplierIds.beta,
        supplierIds.alpha,
      ]);
      const alpha = page.data[2];
      expect(alpha.group).toEqual(supplierGroups[0]);
      expect(alpha.country?.id).toBe(countryIds[0]);
      expect(alpha.payment.bankName).toBe('Ngân hàng thử');
      expect(alpha.representatives).toHaveLength(2);
    });

    it('ignores the order parameter and still sorts newest first', async () => {
      const codes = await listedCodes({ order: 'ASC' });

      expect(codes).toEqual([
        `${codePrefix}-GAMMA`,
        `${codePrefix}-BETA`,
        `${codePrefix}-ALPHA`,
      ]);
    });

    it('paginates with limit and page and keeps the total', async () => {
      const firstPage = await listSuppliers({ limit: 2, page: 1 });
      const secondPage = await listSuppliers({ limit: 2, page: 2 });
      const emptyPage = await listSuppliers({ limit: 2, page: 3 });

      expect(firstPage.data.map((supplier) => supplier.code)).toEqual([
        `${codePrefix}-GAMMA`,
        `${codePrefix}-BETA`,
      ]);
      expect(secondPage.data.map((supplier) => supplier.code)).toEqual([
        `${codePrefix}-ALPHA`,
      ]);
      expect(emptyPage.data).toEqual([]);
      for (const page of [firstPage, secondPage, emptyPage]) {
        expect(page.pagination.totalRecords).toBe(3);
      }
    });

    it('searches by a part of the code, ignoring case', async () => {
      const codes = await listedCodes({
        q: `${codePrefix}-beta`.toLowerCase(),
      });

      expect(codes).toEqual([`${codePrefix}-BETA`]);
    });

    it('searches by name without accents', async () => {
      const codes = await listedCodes({
        q: withoutAccents(`Công ty GAMMA ${codeSuffix}`),
      });

      expect(codes).toEqual([`${codePrefix}-GAMMA`]);
    });

    it('searches by tax code', async () => {
      const codes = await listedCodes({ q: taxCodeOfAlpha });

      expect(codes).toEqual([`${codePrefix}-ALPHA`]);
    });

    it('searches by representative name, accents ignored, finding the supplier once', async () => {
      const page = await listSuppliers({
        q: withoutAccents(representativeName),
      });

      expect(page.data.map((supplier) => supplier.code)).toEqual([
        `${codePrefix}-ALPHA`,
      ]);
      expect(page.pagination.totalRecords).toBe(1);
    });

    it('returns nothing for a keyword that matches no column', async () => {
      const page = await listSuppliers({ q: `${codePrefix}-NOPE` });

      expect(page.data).toEqual([]);
      expect(page.pagination.totalRecords).toBe(0);
    });

    it.each([
      ['ACTIVE', 'ALPHA'],
      ['PAUSED', 'BETA'],
      ['STOPPED', 'GAMMA'],
    ])('filters by status %s', async (status, letter) => {
      const codes = await listedCodes({ status });

      expect(codes).toEqual([`${codePrefix}-${letter}`]);
    });

    it('filters by supplier group', async () => {
      expect(
        await listedCodes({ supplierGroupId: supplierGroups[0].id }),
      ).toEqual([`${codePrefix}-ALPHA`]);
      expect(
        await listedCodes({ supplierGroupId: supplierGroups[1].id }),
      ).toEqual([`${codePrefix}-BETA`]);
    });

    it('filters by country', async () => {
      expect(await listedCodes({ countryId: countryIds[1] })).toEqual([
        `${codePrefix}-BETA`,
      ]);
    });

    it('combines the keyword, status and group filters', async () => {
      const matching = await listedCodes({
        status: 'ACTIVE',
        supplierGroupId: supplierGroups[0].id,
      });
      const conflicting = await listedCodes({
        status: 'PAUSED',
        supplierGroupId: supplierGroups[0].id,
      });

      expect(matching).toEqual([`${codePrefix}-ALPHA`]);
      expect(conflicting).toEqual([]);
    });

    it('drops a deleted supplier from the list and the total', async () => {
      const deletedId = await createSupplier('DELETED', {});
      expect((await listSuppliers({})).pagination.totalRecords).toBe(4);

      await request(app.getHttpServer())
        .delete(`/api/suppliers/${deletedId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);

      const page = await listSuppliers({});
      expect(page.pagination.totalRecords).toBe(3);
      expect(page.data.map((supplier) => supplier.id)).not.toContain(deletedId);
    });

    it.each([
      ['a status outside the enum', { status: 'CLOSED' }],
      ['a supplier group that is not a uuid', { supplierGroupId: 'abc' }],
      ['a country that is not a uuid', { countryId: 'abc' }],
      ['a limit of 0', { limit: 0 }],
      ['a page of 0', { page: 0 }],
      ['a limit that is not a number', { limit: 'many' }],
      ['an order outside the enum', { order: 'SIDEWAYS' }],
    ] as [string, Record<string, string | number>][])(
      'rejects %s with 422',
      async (_label, query) => {
        await authorized('/api/suppliers').query(query).expect(422);
      },
    );
  });

  describe('GET /suppliers/stats', () => {
    it('counts every status and the total adds up', async () => {
      const response = await authorized('/api/suppliers/stats').expect(200);

      const stats = response.body as Record<
        'total' | 'active' | 'paused' | 'stopped',
        number
      >;
      expect(stats.active).toBeGreaterThanOrEqual(1);
      expect(stats.paused).toBeGreaterThanOrEqual(1);
      expect(stats.stopped).toBeGreaterThanOrEqual(1);
      expect(stats.total).toBe(stats.active + stats.paused + stats.stopped);
    });

    it('is not shadowed by the supplier id route', async () => {
      await authorized('/api/suppliers/stats').expect(200);
      await authorized('/api/suppliers/export').expect(200);
    });
  });

  describe('GET /supplier-groups', () => {
    it('is public and returns only id, code and name', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/supplier-groups')
        .expect(200);

      const page = response.body as {
        data: SupplierGroupListItem[];
        pagination: { totalRecords: number };
      };
      expect(page.data.length).toBeGreaterThan(0);
      expect(Object.keys(page.data[0]).sort()).toEqual(['code', 'id', 'name']);
      expect(page.pagination.totalRecords).toBeGreaterThanOrEqual(
        page.data.length,
      );
    });

    it('paginates with limit and page', async () => {
      const firstPage = await request(app.getHttpServer())
        .get('/api/supplier-groups?limit=1&page=1')
        .expect(200);
      const secondPage = await request(app.getHttpServer())
        .get('/api/supplier-groups?limit=1&page=2')
        .expect(200);

      const firstGroups = (firstPage.body as { data: SupplierGroupListItem[] })
        .data;
      const secondGroups = (
        secondPage.body as { data: SupplierGroupListItem[] }
      ).data;
      expect(firstGroups).toHaveLength(1);
      expect(secondGroups).toHaveLength(1);
      expect(secondGroups[0].id).not.toBe(firstGroups[0].id);
    });

    it('searches by code and by name without accents, ignoring case', async () => {
      const [group] = supplierGroups;

      const byCode = await request(app.getHttpServer())
        .get('/api/supplier-groups')
        .query({ q: group.code.toLowerCase() })
        .expect(200);
      const byName = await request(app.getHttpServer())
        .get('/api/supplier-groups')
        .query({ q: withoutAccents(group.name) })
        .expect(200);

      for (const response of [byCode, byName]) {
        expect(
          (response.body as { data: SupplierGroupListItem[] }).data.map(
            (found) => found.id,
          ),
        ).toContain(group.id);
      }
    });

    it('returns nothing for a keyword that matches no group', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/supplier-groups')
        .query({ q: `zzz-no-group-${codeSuffix}` })
        .expect(200);

      expect(
        (
          response.body as {
            data: unknown[];
            pagination: { totalRecords: number };
          }
        ).data,
      ).toEqual([]);
    });

    it('also answers with a token, since the route ignores authentication', async () => {
      await authorized('/api/supplier-groups').expect(200);
    });

    it('rejects a limit of 0 with 422', async () => {
      await request(app.getHttpServer())
        .get('/api/supplier-groups?limit=0')
        .expect(422);
    });
  });
});
