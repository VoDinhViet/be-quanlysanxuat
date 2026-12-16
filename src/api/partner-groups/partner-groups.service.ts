import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { count, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import type { Database } from '../../database/database.type.js';
import { partnerGroups } from '../../database/schemas/index.js';
import { PartnerGroupResDto } from './dto/partner-group.res.dto.js';
import { GetPartnerGroupsReqDto } from './dto/get-partner-groups.req.dto.js';

@Injectable()
export class PartnerGroupsService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getPartnerGroups(
    reqDto: GetPartnerGroupsReqDto,
  ): Promise<OffsetPaginatedDto<PartnerGroupResDto>> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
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
        limit: reqDto.limit,
        offset: reqDto.offset,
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
      new OffsetPaginationDto(total, reqDto),
    );
  }
}
