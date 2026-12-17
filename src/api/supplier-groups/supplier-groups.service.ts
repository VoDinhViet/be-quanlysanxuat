import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { count, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { getOffset } from '../../common/schemas/page-options.schema.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import type { Database } from '../../database/database.type.js';
import { supplierGroups } from '../../database/schemas/index.js';
import type { GetSupplierGroupsReq } from './schemas/get-supplier-groups.req.schema.js';
import { SupplierGroupResDto } from './dto/supplier-group.res.dto.js';

@Injectable()
export class SupplierGroupsService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getSupplierGroups(
    query: GetSupplierGroupsReq,
  ): Promise<OffsetPaginatedDto<SupplierGroupResDto>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const filtersOf = (table: typeof supplierGroups) =>
      keyword
        ? or(
            unaccentILike(table.code, keyword),
            unaccentILike(table.name, keyword),
          )
        : undefined;

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.supplierGroups.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: query.limit,
        offset: getOffset(query),
        orderBy: { createdAt: 'desc' },
      }),
      this.db
        .select({ total: count() })
        .from(supplierGroups)
        .where(filtersOf(supplierGroups)),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(SupplierGroupResDto, entities, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, query),
    );
  }
}
