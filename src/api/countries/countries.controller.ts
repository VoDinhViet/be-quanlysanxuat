import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { ApiAuth } from '../../decorators/http.decorators.js';
import { CountriesService } from './countries.service.js';
import { CountryResDto } from './dto/country.res.dto.js';
import { GetCountriesReqDto } from './dto/get-countries.req.dto.js';

@ApiTags('Countries')
@Controller('countries')
export class CountriesController {
  constructor(private readonly countriesService: CountriesService) {}

  @Get()
  @ApiAuth({
    type: CountryResDto,
    summary: 'List countries',
    isArray: true,
  })
  getCountries(@Query() reqDto: GetCountriesReqDto): Promise<CountryResDto[]> {
    return this.countriesService.getCountries(reqDto);
  }
}
