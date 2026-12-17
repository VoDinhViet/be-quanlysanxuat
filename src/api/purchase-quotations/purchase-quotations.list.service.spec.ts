import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { SQL } from 'drizzle-orm';
import { PgDialect, type SelectedFields } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';
import { EmptyFilter } from 'drizzle-orm/relations';
import { vi, type Mock } from 'vitest';

import { DEFAULT_PAGE_LIMIT, OrderBy } from '../../constants/app.constant.js';
import { purchaseQuotations } from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { PurchaseOrdersService } from '../purchase-orders/purchase-orders.service.js';
import type { GetQuotationsReq } from './schemas/get-quotations.req.schema.js';
import { PurchaseQuotationsService } from './purchase-quotations.service.js';

// `PurchaseOrdersService` kéo theo puppeteer (chỉ có bản ESM) nên spec mock nó thay vì nạp bản thật.
vi.mock('../purchase-orders/purchase-orders.service.js', () => ({
  PurchaseOrdersService: class {},
}));

const renderSql = (query: unknown) => new PgDialect().sqlToQuery(query as SQL);

describe('PurchaseQuotationsService list filters', () => {
  let service: PurchaseQuotationsService;
  let findMany: Mock;
  // Query builder thật (không kết nối) để các truy vấn con của bộ lọc ra đúng SQL khi render.
  const queryBuilderDb = drizzle.mock();

  const listQuery = (
    overrides: Partial<GetQuotationsReq>,
  ): GetQuotationsReq => ({
    limit: DEFAULT_PAGE_LIMIT,
    page: 1,
    order: OrderBy.ASC,
    ...overrides,
  });
  const filterOfFirstCall = () => {
    const { where } = (findMany.mock.calls[0] as unknown[])[0] as {
      where: { RAW: (table: typeof purchaseQuotations) => unknown };
    };
    return where.RAW(purchaseQuotations);
  };
  const renderedFilter = async (overrides: Partial<GetQuotationsReq>) => {
    await service.getQuotations(listQuery(overrides));
    return renderSql(filterOfFirstCall());
  };

  beforeEach(async () => {
    findMany = vi.fn().mockResolvedValue([]);
    const mockDb = {
      // Câu đếm tổng chạy thật sẽ cần kết nối nên trả kết quả giả; mọi `select` khác là truy vấn con.
      select: vi.fn((fields: SelectedFields): unknown =>
        'total' in fields
          ? chainable([{ total: 0 }])
          : queryBuilderDb.select(fields),
      ),
      query: { purchaseQuotations: { findMany } },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        PurchaseQuotationsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: PurchaseOrdersService, useValue: {} },
        { provide: FilesService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(PurchaseQuotationsService);
  });

  it.each([
    ['supplierId', { supplierId: 'supplier-1' }, ['supplier-1']],
    ['purchaseRequestId', { purchaseRequestId: 'request-1' }, ['request-1']],
    ['supplyKeyword', { supplyKeyword: 'bu lông' }, ['%bu lông%', '%bu lông%']],
  ])(
    'filters by %s with an uncorrelated subquery on the quotation id',
    async (_, filter, expectedParams) => {
      const { sql, params } = await renderedFilter(filter);

      // `findMany` đặt bí danh cho bảng gốc, nên không được tham chiếu `purchase_quotations.id`
      // từ trong một `exists` tương quan.
      expect(sql).toContain(
        '"purchase_quotations"."id" in (select "purchase_quotation_items"."quotation_id"',
      );
      expect(sql).not.toMatch(/"quotation_id" = "purchase_quotations"\."id"/);
      expect(params).toEqual(expectedParams);
    },
  );

  it('keeps the three line filters on the same quotation line', async () => {
    const { sql, params } = await renderedFilter({
      supplierId: 'supplier-1',
      purchaseRequestId: 'request-1',
      supplyKeyword: 'bu lông',
    });

    expect(sql.match(/"purchase_quotations"\."id" in \(/g)).toHaveLength(1);
    expect(params).toEqual(
      expect.arrayContaining(['supplier-1', 'request-1', '%bu lông%']),
    );
  });

  it('sends no condition at all when no filter is given', async () => {
    await service.getQuotations(listQuery({}));

    expect(filterOfFirstCall()).toBe(EmptyFilter);
  });
});
