import { Controller, Get, Query } from '@nestjs/common';

import { ApiAuth } from '../../decorators/http.decorators.js';
import { CountriesService } from './countries.service.js';
import { CountryResDto } from './dto/country.res.dto.js';
import {
  getCountriesReqSchema,
  type GetCountriesReq,
} from './schemas/get-countries.req.schema.js';

@Controller('countries')
export class CountriesController {
  constructor(private readonly countriesService: CountriesService) {}

  @Get()
  @ApiAuth({ summary: 'List countries' })
  getCountries(
    @Query({ schema: getCountriesReqSchema }) query: GetCountriesReq,
  ): Promise<CountryResDto[]> {
    return this.countriesService.getCountries(query);
  }
}
