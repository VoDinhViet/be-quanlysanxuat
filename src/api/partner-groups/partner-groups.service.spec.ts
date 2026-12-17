import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import { EmptyFilter } from 'drizzle-orm/relations';
import { vi, type Mock } from 'vitest';

import {
  chainableMock,
  QueryMockArgs,
} from '../../test-utils/chainable-mock.js';
import type { GetPartnerGroupsReq } from './schemas/get-partner-groups.req.schema.js';
import { OrderBy } from '../../constants/app.constant.js';
import { PartnerGroupsService } from './partner-groups.service.js';

const pageOptions = (
  overrides: Partial<GetPartnerGroupsReq> = {},
): GetPartnerGroupsReq => ({
  limit: 10,
  page: 1,
  order: OrderBy.ASC,
  ...overrides,
});

describe('PartnerGroupsService', () => {
  let service: PartnerGroupsService;
  let mockDb: {
    query: { partnerGroups: { findMany: Mock } };
    select: Mock;
  };

  beforeEach(async () => {
    mockDb = {
      query: { partnerGroups: { findMany: vi.fn() } },
      select: chainableMock([{ total: 0 }]),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        PartnerGroupsService,
        { provide: getDrizzleToken(), useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(PartnerGroupsService);
  });

  it('pages the list and reports the total from the count query', async () => {
    mockDb.query.partnerGroups.findMany.mockResolvedValue([
      { id: 'group-1', code: 'VIP', name: 'Khách VIP', createdAt: new Date() },
    ]);
    mockDb.select = chainableMock([{ total: 25 }]);

    const partnerGroups = await service.getPartnerGroups(
      pageOptions({ limit: 10, page: 2 }),
    );

    const [queryArgs] = mockDb.query.partnerGroups.findMany.mock
      .calls[0] as QueryMockArgs[];
    expect(queryArgs).toMatchObject({ limit: 10, offset: 10 });
    expect(partnerGroups.data).toEqual([
      { id: 'group-1', code: 'VIP', name: 'Khách VIP' },
    ]);
    expect(partnerGroups.pagination).toMatchObject({
      limit: 10,
      currentPage: 2,
      totalRecords: 25,
      totalPages: 3,
      nextPage: 3,
      previousPage: 1,
    });
  });

  it.each([
    ['no keyword', undefined, false],
    ['a keyword', 'vip', true],
  ])('filters by %s', async (_label, q, filtered) => {
    mockDb.query.partnerGroups.findMany.mockResolvedValue([]);

    await service.getPartnerGroups(pageOptions({ q }));

    const [queryArgs] = mockDb.query.partnerGroups.findMany.mock
      .calls[0] as QueryMockArgs[];
    const where = queryArgs.where as { RAW: (table: object) => unknown };
    expect(where.RAW({ code: 'code', name: 'name' }) !== EmptyFilter).toBe(
      filtered,
    );
  });
});
