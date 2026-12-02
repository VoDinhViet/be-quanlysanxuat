import { Inject, Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { unaccentILike, containsPattern } from '../../common/utils/search';
import { DRIZZLE } from '../../database/database.module';
import type { Database } from '../../database/database.type';
import { CountryResDto } from './dto/country.res.dto';
import { GetCountriesReqDto } from './dto/get-countries.req.dto';

@Injectable()
export class CountriesService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  async getCountries(reqDto: GetCountriesReqDto): Promise<CountryResDto[]> {
    const keyword = reqDto.q ? containsPattern(reqDto.q) : undefined;

    const entities = await this.db.query.countries.findMany({
      where: {
        RAW: (table) =>
          keyword
            ? (or(
                unaccentILike(table.code, keyword),
                unaccentILike(table.name, keyword),
              ) ?? EmptyFilter)
            : EmptyFilter,
      },
      // Alphabetical, because this list is rendered straight into a dropdown.
      orderBy: { name: 'asc' },
    });

    return plainToInstance(CountryResDto, entities, {
      excludeExtraneousValues: true,
    });
  }
}
