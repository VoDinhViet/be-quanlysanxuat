import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { EmptyFilter } from 'drizzle-orm/relations';
import { vi, type Mock } from 'vitest';

import { QueryMockArgs } from '../../test-utils/chainable-mock.js';
import { CountriesService } from './countries.service.js';

describe('CountriesService', () => {
  let service: CountriesService;
  let mockDb: { query: { countries: { findMany: Mock } } };

  beforeEach(async () => {
    mockDb = { query: { countries: { findMany: vi.fn() } } };
    const moduleRef = await Test.createTestingModule({
      providers: [
        CountriesService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(CountriesService);
  });

  it('returns every country without a filter when no keyword is sent', async () => {
    mockDb.query.countries.findMany.mockResolvedValue([
      { id: 'country-1', code: 'VN', name: 'Việt Nam', logoUrl: null },
    ]);

    const countries = await service.getCountries({});

    const [queryArgs] = mockDb.query.countries.findMany.mock
      .calls[0] as QueryMockArgs[];
    const where = queryArgs.where as { RAW: (table: object) => unknown };
    expect(where.RAW({})).toBe(EmptyFilter);
    expect(queryArgs.orderBy).toBeDefined();
    expect(countries).toEqual([
      { id: 'country-1', code: 'VN', name: 'Việt Nam', logoUrl: null },
    ]);
  });

  it('filters by the keyword when one is sent', async () => {
    mockDb.query.countries.findMany.mockResolvedValue([]);

    await service.getCountries({ q: 'viet' });

    const [queryArgs] = mockDb.query.countries.findMany.mock
      .calls[0] as QueryMockArgs[];
    expect(queryArgs.where).toBeDefined();
  });

  it('drops columns the response DTO does not expose', async () => {
    mockDb.query.countries.findMany.mockResolvedValue([
      {
        id: 'country-1',
        code: 'VN',
        name: 'Việt Nam',
        logoUrl: 'https://flag/vn.png',
        createdAt: new Date(),
      },
    ]);

    const [country] = await service.getCountries({});

    expect(Object.keys(country).sort()).toEqual([
      'code',
      'id',
      'logoUrl',
      'name',
    ]);
  });
});
