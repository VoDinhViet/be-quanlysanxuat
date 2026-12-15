import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { EmptyFilter } from 'drizzle-orm/relations';
import { vi, type Mock } from 'vitest';

import {
  chainableMock,
  QueryMockArgs,
} from '../../test-utils/chainable-mock.js';
import { DRIZZLE } from '../../database/database.module.js';
import { GetSupplierGroupsReqDto } from './dto/get-supplier-groups.req.dto.js';
import { SupplierGroupsService } from './supplier-groups.service.js';

const storedSupplierGroup = {
  id: 'supplier-group-id',
  code: 'NVL',
  name: 'Nguyên vật liệu',
  createdAt: new Date('2026-01-01'),
};

describe('SupplierGroupsService', () => {
  let service: SupplierGroupsService;
  let mockDb: {
    query: { supplierGroups: { findMany: Mock } };
    select: Mock;
  };

  beforeEach(async () => {
    mockDb = {
      query: {
        supplierGroups: {
          findMany: vi.fn().mockResolvedValue([storedSupplierGroup]),
        },
      },
      select: chainableMock([{ total: 1 }]),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        SupplierGroupsService,
        { provide: DRIZZLE, useValue: mockDb },
      ],
    }).compile();
    service = moduleRef.get(SupplierGroupsService);
  });

  it('returns only id, code and name of each group with the total count', async () => {
    const reqDto = plainToInstance(GetSupplierGroupsReqDto, {});

    const page = await service.getSupplierGroups(reqDto);

    expect(page.data).toEqual([
      { id: 'supplier-group-id', code: 'NVL', name: 'Nguyên vật liệu' },
    ]);
    expect(page.pagination.totalRecords).toBe(1);
  });

  it('turns page and limit into an offset on the group query', async () => {
    const reqDto = plainToInstance(GetSupplierGroupsReqDto, {
      page: 3,
      limit: 5,
    });

    await service.getSupplierGroups(reqDto);

    const queryArgs = (
      mockDb.query.supplierGroups.findMany.mock.calls[0] as unknown[]
    )[0] as QueryMockArgs;
    expect(queryArgs.limit).toBe(5);
    expect(queryArgs.offset).toBe(10);
  });

  it('adds no keyword condition to the group query when q is empty', async () => {
    await service.getSupplierGroups(
      plainToInstance(GetSupplierGroupsReqDto, {}),
    );
    await service.getSupplierGroups(
      plainToInstance(GetSupplierGroupsReqDto, { q: 'nvl' }),
    );

    const [withoutKeyword, withKeyword] =
      mockDb.query.supplierGroups.findMany.mock.calls.map(
        (call) => (call as unknown[])[0] as QueryMockArgs,
      );
    const filterOf = (queryArgs: QueryMockArgs) =>
      (queryArgs.where as { RAW: (table: object) => unknown }).RAW({
        code: 'code',
        name: 'name',
      });
    expect(filterOf(withoutKeyword)).toBe(EmptyFilter);
    expect(filterOf(withKeyword)).not.toBe(EmptyFilter);
  });
});
