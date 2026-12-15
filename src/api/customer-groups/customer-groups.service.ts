import { Inject, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { count, or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { DRIZZLE } from '../../database/database.module.js';
import type { Database } from '../../database/database.type.js';
import { customerGroups } from '../../database/schemas/index.js';
import { CustomerGroupResDto } from './dto/customer-group.res.dto.js';
import { GetCustomerGroupsReqDto } from './dto/get-customer-groups.req.dto.js';

@Injectable()
export class CustomerGroupsService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  async getCustomerGroups(
    reqDto: GetCustomerGroupsReqDto,
  ): Promise<OffsetPaginatedDto<CustomerGroupResDto>> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
    const filtersOf = (table: typeof customerGroups) =>
      keyword
        ? or(
            unaccentILike(table.code, keyword),
            unaccentILike(table.name, keyword),
          )
        : undefined;

    const [entities, [{ total }]] = await Promise.all([
      this.db.query.customerGroups.findMany({
        where: { RAW: (table) => filtersOf(table) ?? EmptyFilter },
        limit: reqDto.limit,
        offset: reqDto.offset,
        orderBy: { createdAt: 'desc' },
      }),
      this.db
        .select({ total: count() })
        .from(customerGroups)
        .where(filtersOf(customerGroups)),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(CustomerGroupResDto, entities, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, reqDto),
    );
  }
}
