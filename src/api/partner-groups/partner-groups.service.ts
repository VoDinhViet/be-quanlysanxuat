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
import { partnerGroups } from '../../database/schemas/index.js';
import { PartnerGroupResDto } from './dto/partner-group.res.dto.js';
import type { GetPartnerGroupsReq } from './schemas/get-partner-groups.req.schema.js';

@Injectable()
export class PartnerGroupsService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getPartnerGroups(
    query: GetPartnerGroupsReq,
  ): Promise<OffsetPaginatedDto<PartnerGroupResDto>> {
    const keyword = query.q ? containsPattern(query.q) : undefined;
    const filtersOf = (table: typeof partnerGroups) =>
      keyword
        ? or(
            unaccentILike(table.code, keyword),
            unaccentILike(table.name, keyword),
          )
        : undefined;

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.partnerGroups.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: query.limit,
        offset: getOffset(query),
        orderBy: { createdAt: 'desc' },
      }),
      this.db
        .select({ total: count() })
        .from(partnerGroups)
        .where(filtersOf(partnerGroups)),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(PartnerGroupResDto, entities, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, query),
    );
  }
}
