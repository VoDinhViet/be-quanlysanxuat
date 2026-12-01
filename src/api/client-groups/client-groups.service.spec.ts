import { Test } from '@nestjs/testing';
import { EmptyFilter } from 'drizzle-orm/relations';

import { DRIZZLE } from '../../database/database.module';
import { chainableMock, QueryMockArgs } from '../../test-utils/chainable-mock';
import { PageOptionsDto } from '../../common/dto/offset-pagination/page-options.dto';
import { ClientGroupsService } from './client-groups.service';

const pageOptions = (overrides: Partial<PageOptionsDto> = {}) =>
  Object.assign(new PageOptionsDto(), overrides);

describe('ClientGroupsService', () => {
  let service: ClientGroupsService;
  let mockDb: {
    query: { clientGroups: { findMany: jest.Mock } };
    select: jest.Mock;
  };

  beforeEach(async () => {
    mockDb = {
      query: { clientGroups: { findMany: jest.fn() } },
      select: chainableMock([{ total: 0 }]),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [ClientGroupsService, { provide: DRIZZLE, useValue: mockDb }],
    }).compile();
    service = moduleRef.get(ClientGroupsService);
  });

  it('pages the list and reports the total from the count query', async () => {
    mockDb.query.clientGroups.findMany.mockResolvedValue([
      { id: 'group-1', code: 'VIP', name: 'Khách VIP', createdAt: new Date() },
    ]);
    mockDb.select = chainableMock([{ total: 25 }]);

    const clientGroups = await service.getClientGroups(
      pageOptions({ limit: 10, page: 2 }),
    );

    const [queryArgs] = mockDb.query.clientGroups.findMany.mock
      .calls[0] as QueryMockArgs[];
    expect(queryArgs).toMatchObject({ limit: 10, offset: 10 });
    expect(clientGroups.data).toEqual([
      { id: 'group-1', code: 'VIP', name: 'Khách VIP' },
    ]);
    expect(clientGroups.pagination).toMatchObject({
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
    mockDb.query.clientGroups.findMany.mockResolvedValue([]);

    await service.getClientGroups(pageOptions({ q }));

    const [queryArgs] = mockDb.query.clientGroups.findMany.mock
      .calls[0] as QueryMockArgs[];
    const where = queryArgs.where as { RAW: (table: object) => unknown };
    expect(where.RAW({ code: 'code', name: 'name' }) !== EmptyFilter).toBe(
      filtered,
    );
  });
});
