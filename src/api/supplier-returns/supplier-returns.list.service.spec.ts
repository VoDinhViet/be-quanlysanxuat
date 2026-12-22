import { Test } from '@nestjs/testing';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { SQL } from 'drizzle-orm';
import { PgDialect, type SelectedFields } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';
import { EmptyFilter } from 'drizzle-orm/relations';
import { vi, type Mock } from 'vitest';

import { OrderBy } from '../../constants/app.constant.js';
import { supplierReturns } from '../../database/schemas/index.js';
import { chainable } from '../../test-utils/chainable-mock.js';
import { FilesService } from '../files/files.service.js';
import { InventoryPostingService } from '../inventory/inventory-posting.service.js';
import type { GetSupplierReturnsReq } from './schemas/get-supplier-returns.req.schema.js';
import { PaymentRequestItemsService } from '../payment-requests/payment-request-items.service.js';
import { SupplierReturnsService } from './supplier-returns.service.js';

const renderSql = (query: unknown) => new PgDialect().sqlToQuery(query as SQL);

describe('SupplierReturnsService list filters', () => {
  let service: SupplierReturnsService;
  let findMany: Mock;
  // Query builder thật (không kết nối) để các truy vấn con của bộ lọc ra đúng SQL khi render.
  const queryBuilderDb = drizzle.mock();

  const listQuery = (
    overrides: Partial<GetSupplierReturnsReq>,
  ): GetSupplierReturnsReq => ({
    page: 1,
    limit: 10,
    order: OrderBy.ASC,
    ...overrides,
  });
  const filterOfFirstCall = () => {
    const { where } = (findMany.mock.calls[0] as unknown[])[0] as {
      where: { RAW: (table: typeof supplierReturns) => unknown };
    };
    return where.RAW(supplierReturns);
  };
  const renderedFilter = async (overrides: Partial<GetSupplierReturnsReq>) => {
    await service.getSupplierReturns(listQuery(overrides));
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
      query: { supplierReturns: { findMany } },
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        SupplierReturnsService,
        { provide: getDrizzleToken(), useValue: mockDb },
        { provide: InventoryPostingService, useValue: {} },
        { provide: FilesService, useValue: {} },
        { provide: PaymentRequestItemsService, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(SupplierReturnsService);
  });

  it.each([
    [
      'iqcCode',
      { iqcCode: 'IQC-7' },
      '"supplier_returns"."quality_inspection_id" in (select "id" from "quality_inspections"',
      ['IQC', '%IQC-7%'],
    ],
    [
      'supplyKeyword',
      { supplyKeyword: 'thép' },
      '"supplier_returns"."item_id" in (select "id" from "items"',
      ['%thép%', '%thép%', '%thép%', '%thép%'],
    ],
    [
      'poCode',
      { poCode: 'DMH-1' },
      '"supplier_returns"."purchase_order_id" in (select "id" from "purchase_orders"',
      ['%DMH-1%'],
    ],
    [
      'nkCode',
      { nkCode: 'NK-1' },
      '"supplier_returns"."inventory_receipt_id" in (select "id" from "inventory_receipts"',
      ['%NK-1%'],
    ],
  ])(
    'filters by %s with an uncorrelated subquery on the foreign key',
    async (_, filter, expectedSubquery, expectedParams) => {
      const { sql, params } = await renderedFilter(filter);

      // `findMany` đặt bí danh cho bảng gốc, nên không được tham chiếu `supplier_returns.*` từ
      // trong một `exists` tương quan.
      expect(sql).toContain(expectedSubquery);
      expect(sql).not.toContain('exists');
      expect(params).toEqual(expectedParams);
    },
  );

  it('sends no condition at all when no filter is given', async () => {
    await service.getSupplierReturns(listQuery({}));

    expect(filterOfFirstCall()).toBe(EmptyFilter);
  });
});
