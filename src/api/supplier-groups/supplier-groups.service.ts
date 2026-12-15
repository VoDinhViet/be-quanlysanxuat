import { Inject, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { count, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { DRIZZLE } from '../../database/database.module.js';
import type { Database } from '../../database/database.type.js';
import { supplierGroups } from '../../database/schemas/index.js';
import { GetSupplierGroupsReqDto } from './dto/get-supplier-groups.req.dto.js';
import { SupplierGroupResDto } from './dto/supplier-group.res.dto.js';

@Injectable()
export class SupplierGroupsService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  async getSupplierGroups(
    reqDto: GetSupplierGroupsReqDto,
  ): Promise<OffsetPaginatedDto<SupplierGroupResDto>> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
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
        limit: reqDto.limit,
        offset: reqDto.offset,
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
      new OffsetPaginationDto(total, reqDto),
    );
  }
}
