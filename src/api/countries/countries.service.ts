import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { or } from 'drizzle-orm';
import { EmptyFilter } from 'drizzle-orm/relations';

import { unaccentILike, containsPattern } from '../../common/utils/search.js';
import type { Database } from '../../database/database.type.js';
import type { GetCountriesReq } from './schemas/get-countries.req.schema.js';
import { z } from 'zod';
import {
  countryResSchema,
  type CountryRes,
} from './schemas/country.res.schema.js';

@Injectable()
export class CountriesService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async getCountries(query: GetCountriesReq): Promise<CountryRes[]> {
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

    return z.array(countryResSchema).parse(entities);
  }
}
