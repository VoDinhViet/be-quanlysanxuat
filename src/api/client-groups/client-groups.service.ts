import { Inject, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { count, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto';
import { unaccentILike } from '../../common/utils/search';
import { DRIZZLE } from '../../database/database.module';
import type { Database } from '../../database/database.type';
import { clientGroups } from '../../database/schemas';
import { ClientGroupResDto } from './dto/client-group.res.dto';
import { GetClientGroupsReqDto } from './dto/get-client-groups.req.dto';

@Injectable()
export class ClientGroupsService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  async getClientGroups(
    reqDto: GetClientGroupsReqDto,
  ): Promise<OffsetPaginatedDto<ClientGroupResDto>> {
    const keyword = reqDto.q ? `%${reqDto.q}%` : undefined;
    const filtersOf = (table: typeof clientGroups) =>
      keyword
        ? or(
            unaccentILike(table.code, keyword),
            unaccentILike(table.name, keyword),
          )
        : undefined;

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.clientGroups.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: reqDto.limit,
        offset: reqDto.offset,
        orderBy: { createdAt: 'desc' },
      }),
      this.db
        .select({ total: count() })
        .from(clientGroups)
        .where(filtersOf(clientGroups)),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(ClientGroupResDto, entities, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, reqDto),
    );
  }
}
