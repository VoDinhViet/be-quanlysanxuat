import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, sql } from 'drizzle-orm';

import { limitOf } from '../../common/summary/summary.dto.js';
import {
  asNumber,
  asText,
  dateRangeAndStatusConditions,
} from '../../common/summary/summary.sql.js';
import type { Database } from '../../database/database.type.js';
import { supplierReturns, suppliers } from '../../database/schemas/index.js';
import type { GetSupplierReturnSummaryReq } from './schemas/get-supplier-return-summary.req.schema.js';
import { SupplierReturnSummaryGroupBy } from './supplier-returns.constant.js';
import type { SupplierReturnSummaryRes } from './schemas/supplier-return-summary.res.schema.js';

@Injectable()
export class SupplierReturnsSummaryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  getSummary(
    query: GetSupplierReturnSummaryReq,
  ): Promise<SupplierReturnSummaryRes[]> {
    if (query.groupBy === SupplierReturnSummaryGroupBy.SUPPLIER) {
      return this.summarizeBySupplier(query);
    }

    return this.summarizeByStatus(query);
  }

  private summarizeByStatus(
    query: GetSupplierReturnSummaryReq,
  ): Promise<SupplierReturnSummaryRes[]> {
    return this.db
      .select({
        status: asText(supplierReturns.status),
        returnCount: sql<number>`count(*)::int`,
        totalQuantity: asNumber(sql`sum(${supplierReturns.quantity})`),
      })
      .from(supplierReturns)
      .where(and(...this.filters(query)))
      .groupBy(supplierReturns.status)
      .orderBy(desc(sql`count(*)`), asc(supplierReturns.status));
  }

  // `limit` chỉ áp cho nhóm theo nhà cung cấp: số trạng thái thì có trần sẵn
  private summarizeBySupplier(
    query: GetSupplierReturnSummaryReq,
  ): Promise<SupplierReturnSummaryRes[]> {
    return this.db
      .select({
        supplierId: suppliers.id,
        supplierName: suppliers.name,
        returnCount: sql<number>`count(*)::int`,
        totalQuantity: asNumber(sql`sum(${supplierReturns.quantity})`),
      })
      .from(supplierReturns)
      .innerJoin(suppliers, eq(suppliers.id, supplierReturns.supplierId))
      .where(and(...this.filters(query)))
      .groupBy(suppliers.id, suppliers.name)
      .orderBy(desc(sql`count(*)`), asc(suppliers.name))
      .limit(limitOf(query));
  }

  private filters(query: GetSupplierReturnSummaryReq) {
    return dateRangeAndStatusConditions(
      sql`${supplierReturns.returnDate}`,
      supplierReturns.status,
      query,
    );
  }
}
