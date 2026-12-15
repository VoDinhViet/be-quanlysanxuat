import { Test } from '@nestjs/testing';
import { EmptyFilter } from 'drizzle-orm/relations';
import { vi, type Mock } from 'vitest';

import { DRIZZLE } from '../../database/database.module.js';
import {
  chainableMock,
  QueryMockArgs,
} from '../../test-utils/chainable-mock.js';
import { PageOptionsDto } from '../../common/dto/offset-pagination/page-options.dto.js';
import { CustomerGroupsService } from './customer-groups.service.js';

const pageOptions = (overrides: Partial<PageOptionsDto> = {}) =>
  Object.assign(new PageOptionsDto(), overrides);

describe('CustomerGroupsService', () => {
  let service: CustomerGroupsService;
  let mockDb: {
    query: { customerGroups: { findMany: Mock } };
    select: Mock;
  };

  beforeEach(async () => {
    mockDb = {
      query: { customerGroups: { findMany: vi.fn() } },
      select: chainableMock([{ total: 0 }]),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        CustomerGroupsService,
        { provide: DRIZZLE, useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(CustomerGroupsService);
  });

  it('pages the list and reports the total from the count query', async () => {
    mockDb.query.customerGroups.findMany.mockResolvedValue([
      { id: 'group-1', code: 'VIP', name: 'Khách VIP', createdAt: new Date() },
    ]);
    mockDb.select = chainableMock([{ total: 25 }]);

    const customerGroups = await service.getCustomerGroups(
      pageOptions({ limit: 10, page: 2 }),
    );

    const [queryArgs] = mockDb.query.customerGroups.findMany.mock
      .calls[0] as QueryMockArgs[];
    expect(queryArgs).toMatchObject({ limit: 10, offset: 10 });
    expect(customerGroups.data).toEqual([
      { id: 'group-1', code: 'VIP', name: 'Khách VIP' },
    ]);
    expect(customerGroups.pagination).toMatchObject({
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
    mockDb.query.customerGroups.findMany.mockResolvedValue([]);

    await service.getCustomerGroups(pageOptions({ q }));

    const [queryArgs] = mockDb.query.customerGroups.findMany.mock
      .calls[0] as QueryMockArgs[];
    const where = queryArgs.where as { RAW: (table: object) => unknown };
    expect(where.RAW({ code: 'code', name: 'name' }) !== EmptyFilter).toBe(
      filtered,
    );
  });
});
