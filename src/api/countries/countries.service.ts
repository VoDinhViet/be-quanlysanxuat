import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { plainToInstance } from 'class-transformer';
import { or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import type { Database } from '../../database/database.type.js';
import { CountryResDto } from './dto/country.res.dto.js';
import type { GetCountriesReq } from './schemas/get-countries.req.schema.js';

@Injectable()
export class CountriesService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getCountries(query: GetCountriesReq): Promise<CountryResDto[]> {
    const keyword = query.q ? containsPattern(query.q) : undefined;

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
