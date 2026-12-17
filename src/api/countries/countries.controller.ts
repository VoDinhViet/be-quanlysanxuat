import { Controller, Get, Query } from '@nestjs/common';

import { ApiAuth } from '../../decorators/http.decorators.js';
import { CountriesService } from './countries.service.js';
import {
  getCountriesReqSchema,
  type GetCountriesReq,
} from './schemas/get-countries.req.schema.js';
import type { CountryRes } from './schemas/country.res.schema.js';

@Controller('countries')
export class CountriesController {
  constructor(private readonly countriesService: CountriesService) {}

  @Get()
  @ApiAuth({ summary: 'List countries' })
  getCountries(
    @Query({ schema: getCountriesReqSchema }) query: GetCountriesReq,
  ): Promise<CountryRes[]> {
    return this.countriesService.getCountries(query);
  }
}
