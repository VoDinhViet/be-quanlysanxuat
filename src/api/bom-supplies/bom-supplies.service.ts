import { Inject, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { and, asc, count, eq, isNull, or } from 'drizzle-orm';

import { BomsService } from '../boms/boms.service.js';
import { OffsetPaginationDto } from '../../common/dto/offset-pagination/offset-pagination.dto.js';
import { OffsetPaginatedDto } from '../../common/dto/offset-pagination/paginated.dto.js';
import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import { DRIZZLE } from '../../database/database.module.js';
import type { Database } from '../../database/database.type.js';
import {
  bomItems,
  BomType,
  files,
  items,
  units,
} from '../../database/schemas/index.js';
import { BomSupplyResDto } from './dto/bom-supply.res.dto.js';
import { GetBomSuppliesReqDto } from './dto/get-bom-supplies.req.dto.js';

@Injectable()
export class BomSuppliesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly bomsService: BomsService,
  ) {}

  async getBomSupplies(
    itemId: string,
    bomItemId: string,
    reqDto: GetBomSuppliesReqDto,
  ): Promise<OffsetPaginatedDto<BomSupplyResDto>> {
    await this.bomsService.ensureParentBomItemExists(itemId, bomItemId);

    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;
    const where = and(
      eq(bomItems.parentId, bomItemId),
      eq(bomItems.type, BomType.SUPPLY),
      isNull(bomItems.deletedAt),
      keyword
        ? or(
            unaccentILike(items.code, keyword),
            unaccentILike(items.name, keyword),
          )
        : undefined,
    );

    const [bomSupplies, [{ total }]] = await Promise.all([
      this.db
        .select({
          id: bomItems.id,
          itemId: bomItems.itemId,
          code: items.code,
          revision: items.revision,
          name: items.name,
          quantity: bomItems.quantity,
          note: bomItems.note,
          image: files,
          unit: units,
        })
        .from(bomItems)
        .innerJoin(items, eq(bomItems.itemId, items.id))
        .leftJoin(units, eq(units.id, items.unitId))
        .leftJoin(files, eq(files.id, items.imageFileId))
        .where(where)
        .orderBy(asc(bomItems.sortOrder), asc(bomItems.createdAt))
        .limit(reqDto.limit)
        .offset(reqDto.offset),
      this.db
        .select({ total: count() })
        .from(bomItems)
        .innerJoin(items, eq(bomItems.itemId, items.id))
        .where(where),
    ]);

    return new OffsetPaginatedDto(
      plainToInstance(BomSupplyResDto, bomSupplies, {
        excludeExtraneousValues: true,
      }),
      new OffsetPaginationDto(total, reqDto),
    );
  }
}
